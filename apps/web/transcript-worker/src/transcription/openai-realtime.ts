import type { TranscriptSpeaker } from "@conclave/meeting-core/transcript-types";
import { buildRealtimeTranscriptionConfig, realtimeEndpoint } from "../ai";
import {
  OPENAI_ANSWER_TIMEOUT_MS,
  OPENAI_LONG_TURN_MS,
  OPENAI_MAX_STREAMS,
  OPENAI_MAX_TURN_MS,
  OPENAI_MIN_TURN_MS,
  OPENAI_PAUSE_MS,
  OPENAI_STREAM_IDLE_MS,
  OPENAI_STREAM_MAX_AGE_MS,
  TRANSCRIPT_PCM_SAMPLE_RATE,
  TURN_SILENT_MS,
} from "../constants";
import { isRetryableTranscriptionFailure } from "../transcription-recovery";
import { createSilentPcm16Base64, estimatePcm16Base64SampleCount, safeJsonParse, speakerKey } from "../utils";
import { HumGate } from "./hum-gate";
import { LanePool, type Lane } from "./lane-pool";
import { LaneSocket, type OpenProviderSocket } from "./lane-socket";
import { SocketBudget } from "./socket-budget";
import {
  AudioNotSent,
  type AudioContext,
  type LiveTranscriptionCallbacks,
  type LiveTranscriptionConnectOptions,
  type LiveTranscriptionSession,
} from "./types";
import type { VoiceReading } from "./voice-activity";

type OpenAiRealtimeEvent = {
  type?: string;
  item_id?: string;
  delta?: string;
  transcript?: string;
  error?: { message?: string };
};

type Turn = {
  readonly itemId: string;
  readonly isReplay: boolean;
  heard: boolean;
  sentMs: number;
  quietMs: number;
  answerBy: number;
};

type StreamHost = {
  streamAnswered(stream: SpeakerStream): void;
  streamSpoke(stream: SpeakerStream): void;
  streamFree(stream: SpeakerStream): void;
  streamIdle(stream: SpeakerStream): void;
  streamLost(stream: SpeakerStream, message: string, fromProvider: boolean): void;
  turnEnded(stream: SpeakerStream): void;
  quietSent(stream: SpeakerStream, durationMs: number, playsAt: number): void;
};

class SpeakerStream implements Lane {
  private closed = false;
  private turn: Turn | null = null;
  private readonly unnamed: Turn[] = [];
  private readonly named = new Map<string, Turn>();
  private readonly unanswered = new Set<Turn>();
  private playbackEndsAt = 0;
  private silentTimer: ReturnType<typeof setTimeout> | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly openedAt = Date.now();
  freeSince: number | null = null;
  alive = false;

  constructor(
    public key: string | null,
    private speaker: TranscriptSpeaker | null,
    private readonly socket: LaneSocket,
    private readonly callbacks: LiveTranscriptionCallbacks,
    private readonly host: StreamHost,
  ) {
    this.waitForSpeech();
    if (key !== null) this.freeSince = null;
  }

  claim(key: string, speaker: TranscriptSpeaker): void {
    this.key = key;
    this.speaker = speaker;
    this.freeSince = null;
  }

  get ready(): boolean {
    return !this.closed && this.socket.open;
  }

  get usable(): boolean {
    return !this.closed;
  }

  get old(): boolean {
    return Date.now() - this.openedAt > OPENAI_STREAM_MAX_AGE_MS;
  }

  get owes(): boolean {
    return this.turn !== null || this.unanswered.size > 0;
  }

  get evictable(): boolean {
    return !this.closed && this.freeSince !== null;
  }

  attach(): void {
    this.socket.addEventListener("message", (event) => this.handleEvent(String(event.data ?? "")));
    this.socket.addEventListener("close", () => {
      if (!this.closed) this.host.streamLost(this, "Transcription model disconnected.", false);
    });
    this.socket.addEventListener("error", () => {
      if (!this.closed) this.host.streamLost(this, "Transcription model connection errored.", false);
    });
  }

  appendAudio(audio: string, context: AudioContext): string {
    if (!this.ready || !this.speaker) throw new AudioNotSent();
    this.socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio }));
    const durationMs = (estimatePcm16Base64SampleCount(audio) * 1_000) / TRANSCRIPT_PCM_SAMPLE_RATE;
    const playsAt = Math.max(this.playbackEndsAt, Date.now());
    this.playbackEndsAt = playsAt + durationMs;
    const isQuiet = context.voice === "quiet";
    if (isQuiet && context.lineId === undefined) this.host.quietSent(this, durationMs, playsAt);
    const turn = this.turn ?? this.startTurn(this.speaker, context);
    turn.sentMs += durationMs;
    turn.quietMs = isQuiet ? turn.quietMs + durationMs : 0;
    if (!isQuiet && !turn.heard) {
      turn.heard = true;
      this.callbacks.onHeard?.(turn.itemId, {
        speaker: this.speaker,
        fromSequence: context.sequence,
        untilSequence: context.sequence + 1,
      });
    }
    this.armSilentTimer();
    if (!turn.isReplay && this.isTurnOver(turn)) this.endTurn();
    return turn.itemId;
  }

  endTurn(): void {
    this.stopSilentTimer();
    const turn = this.turn;
    if (!turn || this.closed) return;
    const missingMs = OPENAI_MIN_TURN_MS - turn.sentMs;
    try {
      if (missingMs > 0) {
        const audio = createSilentPcm16Base64(Math.ceil((missingMs * TRANSCRIPT_PCM_SAMPLE_RATE) / 1_000));
        this.socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio }));
      }
      this.socket.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
    } catch {
      return;
    }
    this.turn = null;
    turn.answerBy = Date.now() + OPENAI_ANSWER_TIMEOUT_MS;
    this.unanswered.add(turn);
    this.waitForAnswer();
    this.host.turnEnded(this);
  }

  owedItemIds(): string[] {
    return [...this.unanswered, ...(this.turn ? [this.turn] : [])].map(({ itemId }) => itemId);
  }

  finish(): void {}

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopSilentTimer();
    this.stopWaiting();
    this.socket.close();
  }

  private startTurn(speaker: TranscriptSpeaker, context: AudioContext): Turn {
    const turn: Turn = {
      itemId: `openai-${crypto.randomUUID()}`,
      isReplay: context.lineId !== undefined,
      heard: context.voice !== "quiet",
      sentMs: 0,
      quietMs: 0,
      answerBy: Number.POSITIVE_INFINITY,
    };
    this.turn = turn;
    this.unnamed.push(turn);
    this.freeSince = null;
    if (this.unanswered.size === 0) this.stopWaiting();
    this.callbacks.onAccepted?.(turn.itemId, {
      heard: turn.heard,
      speaker,
      fromSequence: context.sequence,
      untilSequence: context.sequence + 1,
      place: { order: context.order, startMs: context.createdAt },
      lineId: context.lineId,
    });
    return turn;
  }

  private isTurnOver(turn: Turn): boolean {
    if (turn.sentMs >= OPENAI_MAX_TURN_MS) return true;
    if (!turn.heard || turn.quietMs === 0) return false;
    return turn.quietMs >= OPENAI_PAUSE_MS || turn.sentMs >= OPENAI_LONG_TURN_MS;
  }

  private turnNamed(providerItemId: string): Turn | undefined {
    const known = this.named.get(providerItemId);
    if (known) return known;
    const [oldest] = this.unnamed;
    if (oldest) this.named.set(providerItemId, oldest);
    return oldest;
  }

  private answered(turn: Turn): void {
    this.unanswered.delete(turn);
    if (this.unnamed[0] === turn) this.unnamed.shift();
    this.waitForAnswer();
  }

  private handleEvent(raw: string): void {
    if (this.closed) return;
    const event = safeJsonParse(raw) as OpenAiRealtimeEvent | null;
    if (!event || typeof event !== "object") return;
    if (event.type === "error") {
      this.host.streamLost(this, event.error?.message || "Realtime transcription error.", true);
      return;
    }
    if (!event.item_id) return;
    if (!this.alive) {
      this.alive = true;
      this.host.streamAnswered(this);
    }
    if (event.type === "input_audio_buffer.committed") {
      const [oldest] = this.unnamed;
      if (!oldest || oldest === this.turn) return;
      this.named.set(event.item_id, oldest);
      this.unnamed.shift();
      this.extendWait(oldest);
      return;
    }
    if (event.type === "conversation.item.input_audio_transcription.delta" && event.delta) {
      const turn = this.turnNamed(event.item_id);
      if (!turn) return;
      this.extendWait(turn);
      if (event.delta.trim()) this.host.streamSpoke(this);
      this.callbacks.onDelta(turn.itemId, event.delta);
      return;
    }
    const isFailed = event.type === "conversation.item.input_audio_transcription.failed";
    if (!isFailed && event.type !== "conversation.item.input_audio_transcription.completed") return;
    const turn = this.turnNamed(event.item_id);
    if (!turn || !this.unanswered.has(turn)) return;
    this.extendWait(turn);
    this.answered(turn);
    if (event.transcript?.trim()) this.host.streamSpoke(this);
    if (isFailed) {
      void this.callbacks.onItemFailed?.(
        turn.itemId,
        event.error?.message || "Realtime input audio transcription failed.",
      );
    } else {
      void this.callbacks.onFinal(turn.itemId, event.transcript ?? "");
    }
    if (this.owes) return;
    this.waitForSpeech();
    this.host.streamFree(this);
  }

  private armSilentTimer(): void {
    this.stopSilentTimer();
    this.silentTimer = setTimeout(() => {
      this.silentTimer = null;
      this.endTurn();
    }, TURN_SILENT_MS);
  }

  private stopSilentTimer(): void {
    if (this.silentTimer !== null) clearTimeout(this.silentTimer);
    this.silentTimer = null;
  }

  private extendWait(answering: Turn): void {
    const turns = [...this.unanswered];
    const place = turns.indexOf(answering);
    if (place < 0) return;
    const answerBy = Date.now() + OPENAI_ANSWER_TIMEOUT_MS;
    for (const turn of turns.slice(place)) turn.answerBy = answerBy;
    if (place === 0) this.waitForAnswer();
  }

  private waitForAnswer(): void {
    this.stopWaiting();
    const [oldest] = this.unanswered;
    if (!oldest) return;
    this.waitTimer = setTimeout(
      () => this.host.streamLost(this, "Transcription answer timed out.", false),
      oldest.answerBy - Date.now(),
    );
  }

  private waitForSpeech(): void {
    this.stopWaiting();
    this.freeSince = Date.now();
    this.waitTimer = setTimeout(() => this.host.streamIdle(this), OPENAI_STREAM_IDLE_MS);
  }

  private stopWaiting(): void {
    if (this.waitTimer !== null) clearTimeout(this.waitTimer);
    this.waitTimer = null;
  }
}

class OpenAiTranscriptionSession implements LiveTranscriptionSession, StreamHost {
  readonly provider = "openai" as const;
  readonly retellsTurns = true;
  private readonly pool: LanePool<SpeakerStream>;
  private readonly hum = new HumGate<SpeakerStream>();
  private heardFromOpenAi = false;
  private closed = false;

  constructor(
    first: WebSocket,
    openSocket: OpenProviderSocket,
    private readonly callbacks: LiveTranscriptionCallbacks,
    private readonly budget: SocketBudget,
  ) {
    this.pool = new LanePool<SpeakerStream>(budget, {
      open: (key, speaker) => this.openStream(key, speaker, openSocket),
      onReady: () => callbacks.onReady?.(),
      onForget: (stream) => this.hum.forgetCarrier(stream.key, stream),
    });
    this.pool.addSpare(this.openStream(null, null, first));
  }

  streamAnswered(stream: SpeakerStream): void {
    this.heardFromOpenAi = true;
    this.pool.answered(stream);
  }

  streamSpoke(stream: SpeakerStream): void {
    this.hum.providerSpoke(stream.key);
  }

  quietSent(stream: SpeakerStream, durationMs: number, playsAt: number): void {
    this.hum.sent(stream.key, stream, durationMs, playsAt);
  }

  turnEnded(stream: SpeakerStream): void {
    if (this.budget.wanted || stream.old) this.pool.stopAccepting(stream);
  }

  streamFree(stream: SpeakerStream): void {
    if (stream.key !== null && !this.pool.accepts(stream)) this.streamIdle(stream);
    else this.budget.offer();
  }

  streamIdle(stream: SpeakerStream): void {
    this.pool.forget(stream);
    this.pool.wake();
  }

  streamLost(stream: SpeakerStream, message: string, fromProvider: boolean): void {
    if (this.closed) return;
    if (!isRetryableTranscriptionFailure(message) || (fromProvider && !this.heardFromOpenAi)) {
      void this.callbacks.onFailure(message);
      return;
    }
    const owed = stream.owedItemIds();
    this.pool.drop(stream);
    for (const itemId of owed) void this.callbacks.onItemLost?.(itemId, false);
    this.pool.wake();
  }

  ready(speaker: TranscriptSpeaker): boolean {
    return this.pool.laneFor(speaker)?.ready ?? false;
  }

  withholds(speaker: TranscriptSpeaker, voice: VoiceReading, at: number): boolean {
    const verdict = this.hum.check(speakerKey(speaker), voice, at);
    if (verdict === "end turn" || verdict === "start hold") this.pool.acceptingFor(speaker)?.endTurn();
    return verdict === "start hold" || verdict === "hold";
  }

  appendAudio(audio: string, speaker: TranscriptSpeaker, context: AudioContext): string {
    const stream = this.pool.laneFor(speaker);
    if (!stream) throw new AudioNotSent();
    return stream.appendAudio(audio, context);
  }

  endTurn(speaker?: TranscriptSpeaker): void {
    for (const stream of speaker ? [this.pool.acceptingFor(speaker)] : this.pool.allAccepting()) stream?.endTurn();
  }

  fence(providerItemId: string): void {
    for (const stream of Array.from(this.pool.lanes)) {
      if (stream.owedItemIds().includes(providerItemId)) {
        this.streamLost(stream, "Transcription answer timed out.", false);
      }
    }
  }

  close(): void {
    this.closed = true;
    this.pool.close();
  }

  private openStream(
    key: string | null,
    speaker: TranscriptSpeaker | null,
    socket: WebSocket | OpenProviderSocket,
  ): SpeakerStream {
    const stream: SpeakerStream = new SpeakerStream(
      key,
      speaker,
      new LaneSocket(
        socket,
        () => this.pool.wake(),
        (error) =>
          this.streamLost(
            stream,
            error instanceof Error ? error.message : "Realtime transcription connection failed.",
            false,
          ),
      ),
      this.callbacks,
      this,
    );
    stream.attach();
    return stream;
  }
}

const openOpenAiSocket = async (options: LiveTranscriptionConnectOptions, signal?: AbortSignal): Promise<WebSocket> => {
  const response = await fetch(realtimeEndpoint(options.env), {
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      Upgrade: "websocket",
    },
    signal,
  });
  const socket = response.webSocket;
  if (!socket) {
    throw new Error(`Realtime transcription connection failed (${response.status}).`);
  }
  socket.accept();
  socket.send(
    JSON.stringify({
      type: "session.update",
      session: {
        type: "transcription",
        audio: {
          input: {
            format: { type: "audio/pcm", rate: TRANSCRIPT_PCM_SAMPLE_RATE },
            transcription: buildRealtimeTranscriptionConfig({
              model: options.transcriptModel,
              language: options.providerLanguage ?? options.language,
              delay: options.delay,
              locale: options.locale,
              localizationPrompt: options.localizationPrompt,
            }),
            turn_detection: null,
          },
        },
      },
    }),
  );
  return socket;
};

export const connectOpenAiRealtimeTranscription = async (
  options: LiveTranscriptionConnectOptions,
): Promise<LiveTranscriptionSession> => {
  const budget = options.socketBudget ?? new SocketBudget(OPENAI_MAX_STREAMS);
  await budget.acquire(options.signal, options.onSocketBudgetWait);
  let first: WebSocket;
  try {
    first = await openOpenAiSocket(options, options.signal);
  } catch (error) {
    budget.give();
    throw error;
  }
  return new OpenAiTranscriptionSession(
    first,
    (signal) => openOpenAiSocket(options, signal),
    options.callbacks,
    budget,
  );
};
