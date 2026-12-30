import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OPENAI_ANSWER_TIMEOUT_MS,
  OPENAI_LONG_TURN_MS,
  OPENAI_MAX_STREAMS,
  OPENAI_MAX_TURN_MS,
  OPENAI_STREAM_MAX_AGE_MS,
  TRANSCRIPTION_CONNECT_TIMEOUT_MS,
  TRANSCRIPTION_GAP_MARKER as GAP,
  TRANSCRIPTION_RECOVERY_MAX_AUDIO_BYTES as AUDIO_LIMIT,
} from "../transcript-worker/src/constants";
import {
  AUDIO,
  OPENAI,
  SARVAM,
  openAiCommitted,
  openAiDelta,
  openAiFinal,
  sarvamFinal,
  settle,
  transcriptRoomRig,
  type FakeProviderSocket,
  type TestSpeaker,
} from "./transcript-room-rig";

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("@conclave/ai/room-server", async (original) => ({
  ...(await original<typeof import("@conclave/ai/room-server")>()),
  fetchRoomAiEnvironment: lookup,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ada = { userId: "ada", displayName: "Ada" };
const grace = { userId: "grace", displayName: "Grace" };
const CHUNK_MS = (Buffer.from(AUDIO.speech, "base64").length / 2 / 24_000) * 1_000;

const startNotes = async (model = OPENAI) => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const rig = await transcriptRoomRig(lookup, model);
  await rig.start(model === OPENAI ? "en" : "hi");
  const talk = async (ms: number, ...speakers: TestSpeaker[]) => {
    for (let elapsed = 0; elapsed < ms; elapsed += CHUNK_MS) {
      for (const speaker of speakers) await rig.speak(speaker);
      await vi.advanceTimersByTimeAsync(CHUNK_MS);
    }
  };
  const shown = () => {
    const { segments, partials } = rig.viewerTranscript();
    return [...segments, ...partials.values()].map(({ speakerUserId, text }) => [speakerUserId, text]);
  };
  const textsShownFor = (speaker: TestSpeaker): string[] =>
    rig
      .sentMessages()
      .flatMap((message) =>
        message.type === "segment.delta" ? [message.delta] : message.type === "segment.final" ? [message.segment] : [],
      )
      .filter((line) => (line.speakerUserId ?? line.speaker?.userId) === speaker.userId)
      .map((line) => line.text);
  return { ...rig, talk, shown, textsShownFor };
};

const commits = (socket: FakeProviderSocket) =>
  socket.sentTypes().filter((type) => type === "input_audio_buffer.commit").length;

describe("OpenAI: every person has a stream of their own", () => {
  it("two people talking at once each get one whole line under their own name", async () => {
    const { talk, lane, endTurn, shown } = await startNotes();
    await talk(4_000, ada, grace);
    const adaStream = await lane(ada);
    const graceStream = await lane(grace);
    expect(adaStream).not.toBe(graceStream);
    expect([commits(adaStream), commits(graceStream)]).toEqual([0, 0]);

    await endTurn(grace);
    expect([commits(adaStream), commits(graceStream)]).toEqual([0, 1]);
    await talk(1_000, ada);
    await endTurn(ada);
    for (const [socket, words] of [[graceStream, "Grace said this."], [adaStream, "Ada said that."]] as const) {
      expect(commits(socket)).toBe(1);
      socket.emit(openAiCommitted("item_1"));
      socket.emit(openAiFinal("item_1", words));
    }
    await settle();

    expect(shown()).toEqual([["ada", "Ada said that."], ["grace", "Grace said this."]]);
  });

  it("sends a live word to people before it saves it", async () => {
    const { talk, lane, shown, saves, restartedTexts } = await startNotes();
    await talk(1_000, ada);
    const shownWhenSaving: unknown[] = [];
    saves.before = async () => void shownWhenSaving.push(shown());
    (await lane(ada)).emit(openAiDelta("item_1", "Good morning"));
    await settle();

    expect(shownWhenSaving).toEqual([[["ada", "Good morning"]]]);
    expect(await restartedTexts()).toEqual(["Good morning"]);
  });

  it("shows words while the person is still talking, in one line that only grows", async () => {
    const { talk, lane, endTurn, shown, textsShownFor } = await startNotes();
    await talk(1_000, ada);
    const stream = await lane(ada);
    stream.emit(openAiDelta("item_1", "The launch"));
    await settle();
    expect(shown()).toEqual([["ada", "The launch"]]);

    await talk(1_000, ada, grace);
    stream.emit(openAiDelta("item_1", " is on Friday"));
    await endTurn(ada);
    stream.emit(openAiCommitted("item_1"));
    stream.emit(openAiFinal("item_1", "The launch is on Friday."));
    await settle();

    expect(textsShownFor(ada)).toEqual(["The launch", "The launch is on Friday", "The launch is on Friday."]);
    expect(shown()).toEqual([["ada", "The launch is on Friday."]]);
  });

  it("an answer that comes after the person's next turn began stays with its own turn", async () => {
    const { talk, lane, endTurn, shown } = await startNotes();
    await talk(500, ada);
    const stream = await lane(ada);
    await endTurn(ada);
    await talk(500, ada);
    stream.emit(openAiDelta("item_1", "First"));
    stream.emit(openAiCommitted("item_1"));
    stream.emit(openAiDelta("item_2", "Second"));
    stream.emit(openAiFinal("item_1", "First one."));
    await endTurn(ada);
    stream.emit(openAiCommitted("item_2"));
    stream.emit(openAiFinal("item_2", "Second one."));
    stream.emit(openAiFinal("item_1", "First again."));
    await settle();

    expect(shown()).toEqual([["ada", "First one."], ["ada", "Second one."]]);
  });

  it("shows a person's new name on what they say next, and keeps the old one on what they said before", async () => {
    const { talk, lane, endTurn, viewerTranscript } = await startNotes();
    const renamed = { ...ada, displayName: "Ada Lovelace" };
    const streams = new Set<FakeProviderSocket>();
    for (const [index, speaker] of [ada, renamed].entries()) {
      await talk(500, speaker);
      const stream = await lane(speaker);
      streams.add(stream);
      await endTurn(speaker);
      stream.emit(openAiCommitted(`item_${index}`));
      stream.emit(openAiFinal(`item_${index}`, `Line ${index}.`));
      await settle();
    }

    expect(streams.size).toBe(1);
    expect(viewerTranscript().segments.map(({ speakerDisplayName, text }) => [speakerDisplayName, text])).toEqual([
      ["Ada", "Line 0."],
      ["Ada Lovelace", "Line 1."],
    ]);
  });

  it("cuts a very long speech at its first quiet moment, and only cuts mid speech when there is none", async () => {
    const { talk, sendAudio, lane } = await startNotes();
    const breathe = async () => {
      for (const _ of [1, 2]) await sendAudio("silence", ada);
    };
    await talk(OPENAI_LONG_TURN_MS - 1_000, ada);
    const stream = await lane(ada);
    await breathe();
    expect(commits(stream)).toBe(0);
    await talk(2_000, ada);
    expect(commits(stream)).toBe(0);
    await breathe();
    expect(commits(stream)).toBe(1);
    stream.emit(openAiCommitted("item_1"));
    stream.emit(openAiFinal("item_1", "A long first part."));

    await talk(OPENAI_MAX_TURN_MS - CHUNK_MS, ada);
    expect(commits(stream)).toBe(1);
    await talk(2 * CHUNK_MS, ada);
    expect(commits(stream)).toBe(2);
  });

  it("with more people talking than streams, the extra person waits and is still shown under their own name", async () => {
    const { talk, lane, speak, endTurn, shown, providerSockets } = await startNotes();
    const talkers = Array.from({ length: OPENAI_MAX_STREAMS }, (_, index) => ({
      userId: `talker-${index}`,
      displayName: `Talker ${index}`,
    }));
    await talk(1_000, ...talkers, ada);
    expect(providerSockets().filter(({ closed }) => !closed)).toHaveLength(OPENAI_MAX_STREAMS);
    await expect(lane(ada)).rejects.toThrow("No provider connection");

    const [first] = talkers;
    const firstStream = await lane(first);
    await endTurn(first);
    await speak(first);
    firstStream.emit(openAiCommitted("item_1"));
    firstStream.emit(openAiFinal("item_1", "First talker."));
    await settle();
    expect(firstStream.closed).toBe(true);
    const adaStream = await lane(ada);
    expect(adaStream.sent.filter(({ type }) => type === "input_audio_buffer.append")).toHaveLength(
      Math.ceil(1_000 / CHUNK_MS),
    );
    await endTurn(ada);
    adaStream.emit(openAiCommitted("item_1"));
    adaStream.emit(openAiFinal("item_1", "Ada waited."));
    await settle();

    expect(providerSockets().filter(({ closed }) => !closed).length).toBeLessThanOrEqual(OPENAI_MAX_STREAMS);
    expect(shown()).toEqual([["talker-0", "First talker."], ["ada", "Ada waited."]]);
  });

  it("a stream lost mid sentence never takes words off the screen, and another stream finishes the line", async () => {
    const { talk, lane, endTurn, shown, textsShownFor } = await startNotes();
    await talk(1_000, ada, grace);
    const lost = await lane(ada);
    const graceStream = await lane(grace);
    lost.emit(openAiDelta("item_1", "The launch is on"));
    lost.disconnect();
    await settle();
    expect(graceStream.closed).toBe(false);
    expect(shown()).toEqual([["ada", "The launch is on"]]);

    const next = await lane(ada);
    expect(next).not.toBe(lost);
    next.emit(openAiDelta("item_1", "The launch"));
    next.emit(openAiDelta("item_1", " is on Friday"));
    next.emit(openAiCommitted("item_1"));
    next.emit(openAiFinal("item_1", "The launch is on Friday."));
    await endTurn(ada);
    await settle();

    expect(textsShownFor(ada)).toEqual(["The launch is on", "The launch is on Friday", "The launch is on Friday."]);
    expect(shown()).toEqual([["ada", "The launch is on Friday."]]);
  });

  it("words whose stream is lost twice stay on screen with a gap for the rest", async () => {
    const { talk, lane, shown } = await startNotes();
    await talk(1_000, ada);
    const lost = await lane(ada);
    lost.emit(openAiDelta("item_1", "The launch is"));
    lost.disconnect();
    (await lane(ada)).disconnect();
    await settle();

    expect(shown()).toEqual([["ada", `The launch is ${GAP}`]]);
  });

  it("a turn that is never answered is said again in time, although the person's later turns are answered", async () => {
    const { talk, lane, endTurn, shown } = await startNotes();
    await talk(500, ada);
    const stream = await lane(ada);
    await endTurn(ada);
    stream.emit(openAiCommitted("item_0"));
    const turns = OPENAI_ANSWER_TIMEOUT_MS / 5_000;
    for (let turn = 1; turn <= turns && !stream.closed; turn += 1) {
      await vi.advanceTimersByTimeAsync(4_500);
      await talk(500, ada);
      await endTurn(ada);
      stream.emit(openAiCommitted(`item_${turn}`));
      stream.emit(openAiFinal(`item_${turn}`, `Turn ${turn}.`));
    }
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stream.closed).toBe(true);

    const next = await lane(ada);
    next.emit(openAiCommitted("item_again"));
    next.emit(openAiFinal("item_again", "The first turn."));
    await settle();
    expect(shown().slice(0, 2)).toEqual([["ada", "The first turn."], ["ada", "Turn 1."]]);
    expect(shown().flat()).not.toContain(GAP);
  });

  const fillAudioLimit = async (rig: Awaited<ReturnType<typeof startNotes>>, isFull: () => boolean) => {
    const most = Math.ceil((1.25 * AUDIO_LIMIT) / AUDIO.speech.length);
    for (let sent = 0; sent < most && !isFull(); sent += 1) {
      await rig.sendAudio("speech", grace);
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(isFull()).toBe(true);
  };

  it("a turn that lost its first audio before it is said again says so", async () => {
    const rig = await startNotes();
    await rig.talk(1_000, ada);
    const lost = await rig.lane(ada);
    const adaLine = () => rig.room.ledger.active().find(({ speaker }: { speaker: TestSpeaker }) => speaker.userId === "ada");
    await rig.endTurn(ada);
    lost.emit(openAiCommitted("item_1"));
    await fillAudioLimit(rig, () => adaLine().isAudioCut);
    lost.disconnect();
    const next = await rig.lane(ada);
    next.emit(openAiCommitted("item_1"));
    next.emit(openAiFinal("item_1", "is on Friday."));
    await settle();

    expect(rig.shown()).toContainEqual(["ada", `${GAP} is on Friday.`]);
  });

  it("words on screen stay, with a gap, when their audio is dropped while they wait for a stream", async () => {
    const rig = await startNotes();
    await rig.talk(1_000, ada);
    const lost = await rig.lane(ada);
    lost.emit(openAiDelta("item_1", "The launch is on Friday"));
    await fillAudioLimit(rig, () => rig.heldAudioBytes() > AUDIO_LIMIT - 2 * AUDIO.speech.length);
    rig.connectPlans.push({ lateMs: 5_000 });
    lost.disconnect();
    await settle();
    const adaLine = () => rig.room.ledger.active().find(({ speaker }: { speaker: TestSpeaker }) => speaker.userId === "ada");
    await fillAudioLimit(rig, () => adaLine()?.isAudioCut ?? true);
    await vi.advanceTimersByTimeAsync(6_000);
    await settle();

    expect(rig.shown()).toContainEqual(["ada", `The launch is on Friday ${GAP}`]);
    expect(await rig.restartedTexts()).toContain(`The launch is on Friday ${GAP}`);
  });

  it("moves a person to a fresh stream between turns before the hour OpenAI allows is over", async () => {
    const { talk, lane, endTurn, sendAudio } = await startNotes();
    await talk(500, ada);
    const old = await lane(ada);
    for (let turn = 0; turn < OPENAI_STREAM_MAX_AGE_MS / 60_000; turn += 1) {
      await endTurn(ada);
      old.emit(openAiCommitted(`item_${turn}`));
      old.emit(openAiFinal(`item_${turn}`, "Words."));
      await vi.advanceTimersByTimeAsync(60_000);
      await sendAudio("speech", ada);
      expect(await lane(ada)).toBe(old);
    }
    await vi.advanceTimersByTimeAsync(1_000);
    await endTurn(ada);
    old.emit(openAiCommitted("item_last"));
    old.emit(openAiFinal("item_last", "Last words."));
    await sendAudio("speech", ada);

    expect(await lane(ada)).not.toBe(old);
    expect(old.closed).toBe(true);
  });
});

describe("a connection that opened in time is never closed by the time limit for opening it", () => {
  it.each([
    [OPENAI, (socket: FakeProviderSocket, words: string) => socket.emit(openAiFinal("item_1", words))],
    [SARVAM, (socket: FakeProviderSocket, words: string) => socket.emit(sarvamFinal("one", words))],
  ])("%s: the second person can talk for longer than that limit", async (model, answer) => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error("The operation timed out.")), ms);
      return controller.signal;
    });
    const { talk, lane, endTurn, shown, providerSockets } = await startNotes(model);
    await talk(400, ada);
    await talk(400, grace);
    const stream = await lane(grace);
    await talk(TRANSCRIPTION_CONNECT_TIMEOUT_MS + 1_000, grace);
    expect(await lane(grace)).toBe(stream);
    expect(providerSockets()).toHaveLength(2);

    await endTurn(grace);
    answer(stream, "One long sentence.");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(shown()).toContainEqual(["grace", "One long sentence."]);
  });
});
