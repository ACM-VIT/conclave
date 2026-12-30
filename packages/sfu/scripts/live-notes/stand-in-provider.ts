import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { readFrames, type TaggedFrame, type Voice, type Word } from "./voices.js";

const CONNECT_MS = 250;
const WORD_LAG_MS = 300;
const FINAL_LAG_MS = 300;
const SARVAM_FINAL_LAG_MS = 400;
const SARVAM_END_OF_SPEECH_FRAMES = 25;
const MIN_COMMIT_SAMPLES = 2_400;
const HEARD_SHARE = 0.7;
const CUT_SHARE = 0.15;

export type HeardItem = { id: string; socket: number; frames: TaggedFrame[]; answered: boolean };
export type HeardRoom = { items: HeardItem[]; sockets: number; openSockets: number; mostSockets: number; errors: string[] };

type Room = HeardRoom & { voices: Map<number, Voice> };

const wordsIn = (room: Room, frames: readonly TaggedFrame[], sealed: boolean): string[] => {
  const byVoice = new Map<number, Set<number>>();
  for (const { voice, frame } of frames) {
    byVoice.set(voice, (byVoice.get(voice) ?? new Set()).add(frame));
  }
  const heard: { at: number; text: string }[] = [];
  for (const [id, present] of byVoice) {
    const share = ({ fromFrame, toFrame }: Word) => {
      let count = 0;
      for (let frame = fromFrame; frame < toFrame; frame += 1) if (present.has(frame)) count += 1;
      return count / (toFrame - fromFrame);
    };
    for (const word of room.voices.get(id)?.words ?? []) {
      const at = frames.findIndex(({ voice, frame }) => voice === id && frame >= word.fromFrame);
      const part = share(word);
      if (sealed ? part >= HEARD_SHARE : present.has(word.toFrame - 1) && part >= HEARD_SHARE) {
        heard.push({ at, text: word.text });
      } else if (sealed && part >= CUT_SHARE) heard.push({ at, text: `${word.text}~` });
    }
  }
  return heard.sort((left, right) => left.at - right.at).map(({ text }) => text);
};

const serveOpenAi = (socket: WebSocket, room: Room, socketNumber: number): void => {
  const say = (event: object) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
  };
  type Item = HeardItem & { samples: number; said: number };
  const fresh = (): Item => ({ id: `item_${randomUUID().slice(0, 8)}`, socket: socketNumber, frames: [], answered: false, samples: 0, said: 0 });
  let open = fresh();
  const speakWords = (item: Item, words: string[]) => {
    for (const text of words.slice(item.said)) {
      say({
        type: "conversation.item.input_audio_transcription.delta",
        item_id: item.id,
        delta: item.said === 0 ? text : ` ${text}`,
      });
      item.said += 1;
    }
  };
  socket.on("message", (raw: Buffer) => {
    const message = JSON.parse(raw.toString("utf8")) as { type?: string; audio?: string };
    if (message.type === "input_audio_buffer.append") {
      const { frames, untaggedSamples } = readFrames(Buffer.from(message.audio ?? "", "base64"), 24_000);
      const item = open;
      item.frames.push(...frames);
      item.samples += frames.length * 480 + untaggedSamples;
      const words = wordsIn(room, item.frames, false);
      if (words.length > item.said) {
        setTimeout(() => {
          if (!item.answered) speakWords(item, words);
        }, WORD_LAG_MS);
      }
      return;
    }
    if (message.type === "input_audio_buffer.clear") {
      open = fresh();
      return;
    }
    if (message.type !== "input_audio_buffer.commit") return;
    if (open.samples < MIN_COMMIT_SAMPLES) {
      room.errors.push("commit of less than 100 ms");
      say({
        type: "error",
        error: { type: "invalid_request_error", code: "input_audio_buffer_commit_empty", message: "Error committing input audio buffer: buffer too small." },
      });
      return;
    }
    const item = open;
    open = fresh();
    room.items.push(item);
    say({ type: "input_audio_buffer.committed", item_id: item.id, previous_item_id: null });
    setTimeout(() => {
      const words = wordsIn(room, item.frames, true);
      item.answered = true;
      speakWords(item, words);
      say({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: item.id,
        transcript: words.join(" "),
      });
    }, FINAL_LAG_MS);
  });
};

const serveSarvam = (socket: WebSocket, room: Room, socketNumber: number): void => {
  const say = (event: object) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
  };
  let speech: HeardItem | null = null;
  let quietFrames = 0;
  const endSpeech = () => {
    const ended = speech;
    speech = null;
    if (!ended) return;
    room.items.push(ended);
    say({ type: "events", data: { signal_type: "END_SPEECH" } });
    setTimeout(() => {
      ended.answered = true;
      say({ type: "data", data: { request_id: ended.id, transcript: wordsIn(room, ended.frames, true).join(" ") } });
    }, SARVAM_FINAL_LAG_MS);
  };
  socket.on("message", (raw: Buffer) => {
    const message = JSON.parse(raw.toString("utf8")) as { type?: string; audio?: { data: string } };
    if (message.type === "flush" || message.type === "end_of_stream") {
      endSpeech();
      return;
    }
    for (const frame of readFrames(Buffer.from(message.audio?.data ?? "", "base64"), 16_000).frames) {
      const voiced = room.voices
        .get(frame.voice)
        ?.words.some(({ fromFrame, toFrame }) => frame.frame >= fromFrame && frame.frame < toFrame);
      if (voiced && !speech) {
        speech = { id: `utterance_${randomUUID().slice(0, 8)}`, socket: socketNumber, frames: [], answered: false };
        say({ type: "events", data: { signal_type: "START_SPEECH" } });
      }
      if (!speech) continue;
      speech.frames.push(frame);
      quietFrames = voiced ? 0 : quietFrames + 1;
      if (quietFrames >= SARVAM_END_OF_SPEECH_FRAMES) endSpeech();
    }
  });
};

const keyOf = (request: IncomingMessage): string =>
  String(request.headers["api-subscription-key"] ?? request.headers.authorization ?? "").replace(/^Bearer /, "");

export const startStandInProvider = async () => {
  const rooms = new Map<string, Room>();
  const server = createServer();
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, stream, head) => {
    const room = rooms.get(keyOf(request));
    if (!room) {
      stream.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    setTimeout(() => {
      sockets.handleUpgrade(request, stream, head, (socket) => {
        room.sockets += 1;
        room.openSockets += 1;
        room.mostSockets = Math.max(room.mostSockets, room.openSockets);
        socket.on("close", () => {
          room.openSockets -= 1;
        });
        if (request.url?.includes("speech-to-text")) serveSarvam(socket, room, room.sockets);
        else serveOpenAi(socket, room, room.sockets);
      });
    }, CONNECT_MS);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    openAiUrl: `http://127.0.0.1:${port}/v1/realtime`,
    sarvamUrl: `http://127.0.0.1:${port}/speech-to-text/ws`,
    room: (key: string, voices: readonly Voice[]): HeardRoom => {
      const room: Room = {
        voices: new Map(voices.map((voice) => [voice.id, voice])),
        items: [],
        sockets: 0,
        openSockets: 0,
        mostSockets: 0,
        errors: [],
      };
      rooms.set(key, room);
      return room;
    },
    close: () => {
      for (const socket of sockets.clients) socket.terminate();
      server.close();
    },
  };
};
