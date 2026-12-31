import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OPENAI_ANSWER_TIMEOUT_MS as ANSWER_TIMEOUT,
  TRANSCRIPTION_GAP_MARKER as GAP,
  TRANSCRIPTION_LINE_DEADLINE_MS as DEADLINE,
  TRANSCRIPTION_RECOVERY_MAX_AUDIO_BYTES as REPLAY_AUDIO_LIMIT,
} from "../transcript-worker/src/constants";
import {
  AUDIO,
  OPENAI,
  SARVAM,
  answerSarvamReplays,
  openAiCommitted,
  openAiDelta,
  openAiFinal,
  sarvamFinal,
  sarvamSpeechEnd,
  sarvamSpeechStart,
  settle,
  transcriptRoomRig,
} from "./transcript-room-rig";

const SETTLE = 2_500;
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

const rig = (transcriptModel: string) => transcriptRoomRig(lookup, transcriptModel);
const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});
const ada = { userId: "ada", displayName: "Ada" };
const grace = { userId: "grace", displayName: "Grace" };
const speakers = (segments: { text: string; speakerUserId?: string }[]) =>
  segments.map(({ text, speakerUserId }) => [text, speakerUserId]);
const speechSent = (socket: { sent: Record<string, unknown>[] }) =>
  socket.sent.filter((message) => {
    const audio = (message as { audio?: unknown }).audio;
    return typeof audio === "string" ? audio === AUDIO.speech : Boolean((audio as { data?: string } | undefined)?.data);
  }).length;
const speechOpenedAfter = (all: { sent: Record<string, unknown>[] }[], socket: { sent: Record<string, unknown>[] }) =>
  all.slice(all.indexOf(socket) + 1).reduce((sum, each) => sum + speechSent(each), 0);

describe("Neon C1: an unanswered Sarvam utterance never takes a later utterance's final", () => {
  it.each(["a false start on noise", "speech Sarvam never transcribes"] as const)(
    "after %s, the next speaker's final lands under that speaker",
    async (unanswered) => {
      vi.useFakeTimers();
      quiet();
      const { room, providerSockets, lane, start, speak, sendAudio, endTurn } = await rig(SARVAM);
      await start("hi");
      const [socket] = providerSockets();
      await speak(ada);
      socket.emit(sarvamSpeechStart());
      await endTurn(ada);
      socket.emit(sarvamFinal("first", "First."));
      await vi.advanceTimersByTimeAsync(SETTLE + 500);

      if (unanswered === "a false start on noise") await sendAudio("noise", ada);
      else await speak(ada);
      const second = await lane(ada);
      second.emit(sarvamSpeechStart());
      await endTurn(ada);
      await vi.advanceTimersByTimeAsync(DEADLINE + 100);
      expect(second.closed).toBe(true);

      await speak(grace);
      await settle();
      const replacement = providerSockets().at(-1)!;
      expect(replacement).not.toBe(second);
      replacement.emit(sarvamSpeechStart());
      await endTurn(grace);
      second.emit(sarvamFinal("late", "The unanswered utterance, late."));
      replacement.emit(sarvamFinal("ship", "Ship it Friday."));
      await vi.advanceTimersByTimeAsync(DEADLINE + 100);

      const expected = unanswered === "a false start on noise"
        ? [["First.", "ada"], ["Ship it Friday.", "grace"]]
        : [["First.", "ada"], [GAP, "ada"], ["Ship it Friday.", "grace"]];
      expect(speakers(room.segments)).toEqual(expected);
    },
  );
});

describe("Neon C3: finished or unowned Sarvam audio is never replayed", () => {
  it("a turn whose answer has settled is never replayed", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, endTurn, savedTexts } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamFinal("hello", "Hello."));
    await settle();
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(SETTLE + 600);

    socket.disconnect();
    await settle();
    expect(speechOpenedAfter(providerSockets(), socket)).toBe(0);
    expect(savedTexts()).toEqual(["Hello."]);
  });

  it("heard speech Sarvam never signalled is replayed after a reconnect and ends as a gap if still unanswered", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, lane, start, speak, endTurn, savedTexts } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    await endTurn(ada);
    socket.emit(sarvamFinal("one", "First."));
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await speak(grace);
    await endTurn(grace);
    const graceLane = await lane(grace);
    await vi.advanceTimersByTimeAsync(5_000);
    graceLane.disconnect();
    await vi.advanceTimersByTimeAsync(600);

    expect(speechOpenedAfter(providerSockets(), graceLane)).toBe(1);
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(savedTexts()).toEqual(["First.", GAP]);
  });

  it("noise turns are never replayed", async () => {
    vi.useFakeTimers();
    const { providerSockets, start, sendAudio, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    for (const kind of ["noise", "clicks", "silence"] as const) {
      await sendAudio(kind, ada);
      await endTurn(ada);
    }
    const sentBefore = socket.sent.flatMap((message) => {
      const data = (message as { audio?: { data?: string } }).audio?.data;
      return data ? [data] : [];
    });
    socket.disconnect();
    await settle();
    const resent = providerSockets()[1].sent.filter((message) =>
      sentBefore.includes((message as { audio?: { data?: string } }).audio?.data ?? ""),
    );
    expect([sentBefore.length, resent]).toEqual([1, []]);
  });
});

describe("Neon C4 and H1: replayed lines are claimed by their own audio", () => {
  it("speech buffered while reconnecting never takes an older line's place or speaker", async () => {
    vi.useFakeTimers();
    quiet();
    const harness = await rig(SARVAM);
    const { room, providerSockets, connectPlans, start, speak, endTurn } = harness;
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    await endTurn(ada);

    connectPlans.push("unreachable");
    socket.disconnect();
    await settle();
    await speak(grace);
    await endTurn(grace);
    await vi.advanceTimersByTimeAsync(700);
    await answerSarvamReplays(harness, [[ada, "a", "Ada's words."]]);
    const graceLane = await harness.lane(grace);
    graceLane.emit(sarvamSpeechStart());
    graceLane.emit(sarvamFinal("g", "Grace's words."));
    await vi.advanceTimersByTimeAsync(SETTLE + 600);

    expect(speakers(room.segments)).toEqual([["Ada's words.", "ada"], ["Grace's words.", "grace"]]);
  });

  it("a speech signal that comes after the replay still binds the replayed line", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, start, sendAudio, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await sendAudio("softSpeech", ada);
    socket.emit(sarvamSpeechStart());
    await endTurn(ada);

    socket.disconnect();
    await settle();
    const replacement = providerSockets()[1];
    replacement.emit(sarvamSpeechStart());
    replacement.emit(sarvamFinal("a", "Quiet words."));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([["Quiet words.", "ada"]]);
  });

  it("a replay whose own connection fails partway ends that line as a gap and leaves the other speaker's line alone", async () => {
    vi.useFakeTimers();
    quiet();
    const harness = await rig(SARVAM);
    const { room, providerSockets, connectPlans, start, speak, endTurn } = harness;
    await start("hi");
    for (const speaker of [ada, grace]) {
      await speak(speaker);
      (await harness.lane(speaker)).emit(sarvamSpeechStart());
      await endTurn(speaker);
    }

    connectPlans.push(1);
    (await harness.lane(ada)).disconnect();
    await vi.advanceTimersByTimeAsync(300);
    expect(providerSockets().filter(({ closed }) => !closed)).toHaveLength(1);
    await answerSarvamReplays(harness, [[grace, "g", "Grace second."]]);
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([[GAP, "ada"], ["Grace second.", "grace"]]);
  });
});

describe("Neon H2: two utterances in one commit window each keep their own audio", () => {
  it("a partly answered turn is never replayed after a reconnect; it keeps its words and marks the rest as not captioned", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, lane, start, speak, endTurn, savedTexts } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    socket.emit(sarvamFinal("first", "First."));
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await speak(ada);
    const second = await lane(ada);
    second.emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(200);
    await speak(ada);
    second.emit(sarvamSpeechEnd());
    second.emit(sarvamSpeechStart());
    second.emit(sarvamFinal("one", "One."));
    await settle();
    await endTurn(ada);

    second.disconnect();
    await settle();
    expect(speechOpenedAfter(providerSockets(), second)).toBe(0);
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(savedTexts()).toEqual(["First.", `One. ${GAP}`]);
  });
});

describe("Neon H3: committed or buffered speech is never lost without a trace", () => {
  it("an OpenAI commit not yet acknowledged shows as a gap after a restart and a takeover", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, start, speak, endTurn, savedTexts, restartedTexts } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    expect(await restartedTexts()).toEqual([GAP]);

    socket.emit({ type: "error", error: { message: "Invalid API key provided." } });
    await settle();
    expect(room.session?.status).toBe("takeover_needed");
    expect(savedTexts()).toEqual([GAP]);
  });

  it("switching language while reconnecting sends the new provider every owed line and the buffered speech", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, connectPlans, lane, start, switchTo, speak, endTurn, savedTexts } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    socket.emit(openAiCommitted("a"));
    await settle();

    connectPlans.push("unreachable", "unreachable");
    socket.disconnect();
    await settle();
    await speak(grace);
    await endTurn(grace);
    await switchTo("fr");
    for (const [speaker, words] of [[grace, "Grace in French."], [ada, "Ada in French."]] as const) {
      const french = await lane(speaker);
      expect(french.sentTypes().filter((type) => type === "input_audio_buffer.commit")).toHaveLength(1);
      french.emit(openAiCommitted("fr_1"));
      french.emit(openAiFinal("fr_1", words));
    }
    await settle();

    expect(savedTexts()).toEqual(["Ada in French.", "Grace in French."]);
  });

  it("audio sent while a switch saves the session is captioned by the provider still running", async () => {
    vi.useFakeTimers();
    const { room, providerSockets, start, switchTo, speak, endTurn, savedTexts } = await rig(OPENAI);
    await start("en");
    const [english] = providerSockets();
    const storage = (room as unknown as { state: { storage: { put: (key: string, value: unknown) => Promise<void> } } }).state.storage;
    const put = storage.put.bind(storage);
    let release: () => void = () => {};
    storage.put = (key, value) => {
      storage.put = put;
      return new Promise<void>((resolve) => {
        release = () => void put(key, value).then(resolve);
      });
    };
    const switching = switchTo("hi");
    await settle();
    await speak(ada);
    await endTurn(ada);
    expect(english.sentTypes()).toContain("input_audio_buffer.commit");
    english.emit(openAiCommitted("en_1"));
    release();
    await switching;
    await settle();
    expect(providerSockets().at(-1)).not.toBe(english);
    english.emit(openAiFinal("en_1", "Said during the switch."));
    await settle();
    expect(savedTexts()).toEqual(["Said during the switch."]);
  });

  it("Sarvam: a second speaker without a turn end still gets a line of their own", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, lane, start, speak, endTurn } = await rig(SARVAM);
    await start("hi");
    await speak(ada);
    await speak(grace);
    await endTurn(grace);
    (await lane(ada)).emit(sarvamFinal("a", "Ada speaks."));
    (await lane(grace)).emit(sarvamFinal("g", "Grace answers."));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([["Ada speaks.", "ada"], ["Grace answers.", "grace"]]);
  });

  it("Sarvam: soft speech our check hears ends as a gap when Sarvam never answers", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, lane, start, speak, sendAudio, endTurn, savedTexts } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    socket.emit(sarvamFinal("first", "First."));
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await sendAudio("softSpeech", ada);
    (await lane(ada)).emit(sarvamSpeechStart());
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(savedTexts()).toEqual(["First.", GAP]);
  });
});

describe("Neon H4: one OpenAI item failing ends only that line", () => {
  it("the live session stays up and the other line still finishes", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, start, speak, endTurn, savedTexts } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    for (const itemId of ["bad", "good"]) {
      await speak(ada);
      await endTurn(ada);
      socket.emit(openAiCommitted(itemId));
    }
    socket.emit({
      type: "conversation.item.input_audio_transcription.failed",
      item_id: "bad",
      error: { message: "This item could not be transcribed" },
    });
    socket.emit(openAiFinal("good", "Good line."));
    await settle();

    expect(room.session?.status).toBe("live");
    expect(socket.closed).toBe(false);
    expect(savedTexts()).toEqual([GAP, "Good line."]);
  });
});

describe("Neon H5: every Sarvam line takes the speaker of its own audio", () => {
  it("a speech signal that came before the speaker's audio was heard takes that speaker once it is", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, lane, start, speak, sendAudio, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    socket.emit(sarvamFinal("a", "Ada first."));
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await sendAudio("silence", grace);
    const graceLane = await lane(grace);
    graceLane.emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(200);
    await speak(grace);
    await endTurn(grace);
    await vi.advanceTimersByTimeAsync(1_700);
    graceLane.emit(sarvamFinal("g", "Grace next."));
    await vi.advanceTimersByTimeAsync(SETTLE);

    expect(speakers(room.segments)).toEqual([["Ada first.", "ada"], ["Grace next.", "grace"]]);
  });

  it("a speaker who interrupts within the hangover gets their own line", async () => {
    vi.useFakeTimers();
    const { room, lane, start, speak, endTurn } = await rig(SARVAM);
    await start("hi");
    await speak(ada);
    (await lane(ada)).emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(250);
    await speak(grace);
    (await lane(grace)).emit(sarvamSpeechStart());
    await endTurn(grace);
    (await lane(ada)).emit(sarvamFinal("a", "Ada starts."));
    (await lane(grace)).emit(sarvamFinal("g", "Grace interrupts."));
    await vi.advanceTimersByTimeAsync(6_000);

    expect(speakers(room.segments)).toEqual([["Ada starts.", "ada"], ["Grace interrupts.", "grace"]]);
  });

  it("a speech signal later than the lookback still takes the speaker whose speech it was", async () => {
    vi.useFakeTimers();
    const { room, providerSockets, lane, start, speak, sendAudio, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    socket.emit(sarvamFinal("first", "First."));
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await speak(ada);
    const again = await lane(ada);
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(1_600);
    await sendAudio("noise", grace);
    await vi.advanceTimersByTimeAsync(100);
    again.emit(sarvamSpeechStart());
    again.emit(sarvamFinal("late", "Ada again."));
    await vi.advanceTimersByTimeAsync(SETTLE);

    expect(speakers(room.segments)).toEqual([["First.", "ada"], ["Ada again.", "ada"]]);
  });
});

describe("Neon M: nothing a line or a replaced provider held outlives it", () => {
  it("M1: stopping notes leaves nothing behind, and a closed connection forgets its ended lines", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, start, switchTo, speak, endTurn, stop, retainedLineState } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    socket.emit(openAiCommitted("a"));
    socket.emit(openAiFinal("a", "Done."));
    await switchTo("hi");
    await settle();
    expect(socket.closed).toBe(true);
    expect((room as unknown as { ledger: { size: number } }).ledger.size).toBe(0);

    await stop();
    expect(retainedLineState()).toEqual({ lines: 0, connections: 0, unownedAudio: 0, bufferedAudio: 0, timers: 0 });
  });

  it("M2: a replaced provider's lines let their replay audio go", async () => {
    vi.useFakeTimers();
    const { room, providerSockets, start, switchTo, speak, endTurn, heldAudioBytes } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    socket.emit(openAiCommitted("a"));
    await switchTo("hi");
    expect((room as unknown as { ledger: { size: number } }).ledger.size).toBeGreaterThan(0);
    expect(heldAudioBytes()).toBe(0);
  });

  it("M3: a takeover closes replaced providers and ends their lines", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, switchTo, speak, endTurn, savedTexts } = await rig(OPENAI);
    await start("en");
    const [english] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    english.emit(openAiCommitted("a"));
    await switchTo("hi");
    const hindi = providerSockets()[1];
    hindi.emit({ type: "error", error: { message: "Invalid API key provided." } });
    await settle();

    expect(english.closed).toBe(true);
    expect(savedTexts()).toEqual([GAP]);
  });

  it("M4: a restore that loses to a host's new session never fails that session", async () => {
    vi.useFakeTimers();
    quiet();
    const { room } = await transcriptRoomRig(lookup, OPENAI, { OPENAI_API_KEY: "sk-global" });
    const internals = room as unknown as {
      session: { status: string } | null;
      sessionRevision: number;
      restorePersistedGlobalSession(snapshot: object): Promise<void>;
      closeTranscriptionProvider(keepOwed: boolean): void;
    };
    let release: () => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise((resolve) => {
        release = () => resolve({ webSocket: null, status: 503 });
      })),
    );
    const restoring = internals.restorePersistedGlobalSession({
      session: {
        roomId: "room",
        status: "live",
        controller: null,
        transcriptModel: OPENAI,
        qaModel: "gpt-6.1-sol",
        transportMode: "browser",
        keySource: "global",
        startedAt: Date.now(),
        updatedAt: Date.now(),
        error: null,
      },
      segments: [],
      sequence: 0,
    });
    await settle();
    internals.sessionRevision += 1;
    internals.closeTranscriptionProvider(true);
    internals.session = { ...internals.session!, status: "starting" };
    release();
    await restoring;

    expect(internals.session?.status).toBe("starting");
  });

  it("M5: a replayed line keeps the words it showed until the replacement sends its own", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, endTurn, savedTexts } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    socket.emit(openAiCommitted("a"));
    socket.emit(openAiDelta("a", "Words of a"));
    await settle();

    socket.disconnect();
    await settle();
    providerSockets()[1].emit(openAiCommitted("a2"));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(savedTexts()).toEqual([`Words of a ${GAP}`]);
  });

  it("M5: the replacement's own words replace the old ones instead of adding to them", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, endTurn, savedTexts, viewerTranscript } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    socket.emit(openAiCommitted("a"));
    socket.emit(openAiDelta("a", "Words of a"));
    await settle();

    socket.disconnect();
    await settle();
    const replacement = providerSockets()[1];
    replacement.emit(openAiCommitted("a2"));
    replacement.emit(openAiDelta("a2", "Fresh words"));
    await settle();
    expect([...viewerTranscript().partials.values()].map(({ text }) => text)).toEqual(["Fresh words"]);
    replacement.emit(openAiFinal("a2", "Fresh words, done."));
    await settle();
    expect(savedTexts()).toEqual(["Fresh words, done."]);
  });

  it("M6: a live reconnect keeps a replaced provider's words on viewers' screens", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, switchTo, speak, endTurn, viewerTranscript } = await rig(OPENAI);
    await start("en");
    const [english] = providerSockets();
    await speak(ada);
    await endTurn(ada);
    english.emit(openAiCommitted("a"));
    english.emit(openAiDelta("a", "Still draining"));
    await switchTo("hi");
    const hindi = providerSockets()[1];
    await speak(grace);
    await endTurn(grace);
    hindi.emit(openAiCommitted("h"));
    hindi.emit(openAiDelta("h", "Live words"));
    await settle();

    hindi.disconnect();
    await settle();
    expect([...viewerTranscript().partials.values()].map(({ text }) => text)).toEqual(["Still draining", "Live words"]);
  });
});

describe("Sarvam: a line heard after its speech signal owns that speech", () => {
  const signalBeforeSpeech = async () => {
    const harness = await rig(SARVAM);
    await harness.start("hi");
    const [first] = harness.providerSockets();
    await harness.speak(ada);
    first.emit(sarvamSpeechStart());
    await harness.endTurn(ada);
    first.emit(sarvamFinal("one", "First."));
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await harness.sendAudio("silence", grace);
    const socket = await harness.lane(grace);
    socket.emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(250);
    await harness.speak(grace);
    await harness.endTurn(grace);
    await vi.advanceTimersByTimeAsync(1_600);
    return { ...harness, socket };
  };

  it("a reconnect replays it as that one line, with no gap beside it", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, socket } = await signalBeforeSpeech();

    socket.disconnect();
    await settle();
    const replacement = providerSockets().at(-1)!;
    replacement.emit(sarvamSpeechStart());
    replacement.emit(sarvamFinal("two", "Second."));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([["First.", "ada"], ["Second.", "grace"]]);
  });

  it("its final lets that speech go, so a reconnect never replays it into a second caption", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, socket, retainedLineState } = await signalBeforeSpeech();
    socket.emit(sarvamFinal("two", "Second."));
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(retainedLineState().unownedAudio).toBe(0);

    socket.disconnect();
    await settle();
    expect(speechOpenedAfter(providerSockets(), socket)).toBe(0);
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(speakers(room.segments)).toEqual([["First.", "ada"], ["Second.", "grace"]]);
  });
});

describe("Sarvam: a final that comes before our check resolved its signal", () => {
  it("takes the speech heard after its signal, with its speaker, so a reconnect never replays it", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, lane, start, speak, sendAudio, endTurn, retainedLineState } = await rig(SARVAM);
    await start("hi");
    const [first] = providerSockets();
    await speak(ada);
    first.emit(sarvamSpeechStart());
    await endTurn(ada);
    first.emit(sarvamFinal("one", "First."));
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await sendAudio("silence", grace);
    const socket = await lane(grace);
    socket.emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(250);
    await speak(grace);
    await endTurn(grace);
    await vi.advanceTimersByTimeAsync(300);
    socket.emit(sarvamFinal("two", "Yes."));
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(retainedLineState().unownedAudio).toBe(0);

    socket.disconnect();
    await settle();
    expect(speechOpenedAfter(providerSockets(), socket)).toBe(0);
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(speakers(room.segments)).toEqual([["First.", "ada"], ["Yes.", "grace"]]);
  });
});

describe("Sarvam: a line waits while its speaker is still talking", () => {
  it.each([
    ["after Sarvam has signalled speech", true],
    ["before Sarvam has signalled anything", false],
  ])("speech longer than the deadline still ends as one caption, %s", async (_, signals) => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, lane, start, speak, endTurn, savedTexts } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    if (signals) {
      await speak(grace);
      socket.emit(sarvamSpeechStart());
      await endTurn(grace);
      socket.emit(sarvamFinal("one", "First."));
      await vi.advanceTimersByTimeAsync(SETTLE + 500);
    }

    await speak(ada);
    const adaLane = await lane(ada);
    if (signals) adaLane.emit(sarvamSpeechStart());
    for (let elapsed = 0; elapsed < DEADLINE + 5_000; elapsed += 250) {
      await vi.advanceTimersByTimeAsync(250);
      await speak(ada);
    }
    await endTurn(ada);
    adaLane.emit(sarvamFinal("long", "A long thought."));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(savedTexts()).toEqual([...(signals ? ["First."] : []), "A long thought."]);
  });
});

describe("Sarvam: a line's wait follows its own audio", () => {
  it("a turn with two speech signals and one late answer ends at its own deadline with the answer and a gap marker", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, endTurn, savedTexts } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(700);
    await speak(ada);
    socket.emit(sarvamSpeechEnd());
    socket.emit(sarvamSpeechStart());
    await endTurn(ada);

    await vi.advanceTimersByTimeAsync(DEADLINE - 700 + 100);
    socket.emit(sarvamFinal("two", "Second."));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(savedTexts()).toEqual([`Second. ${GAP}`]);
  });
});

describe("Sarvam: a replayed line is claimed once", () => {
  it("speech our check missed in the next replayed line binds that line, not one already claimed", async () => {
    vi.useFakeTimers();
    quiet();
    const harness = await rig(OPENAI);
    const { room, providerSockets, connectPlans, start, switchTo, useModel, speak, sendAudio, endTurn } = harness;
    await start("en");
    const [socket] = providerSockets();
    await speak(ada);
    await speak(ada);
    await endTurn(ada);
    await sendAudio("whisper", grace);
    await endTurn(grace);
    const graceStream = await harness.lane(grace);
    socket.emit(openAiCommitted("a"));
    graceStream.emit(openAiCommitted("g"));
    graceStream.emit(openAiDelta("g", "Grace so far"));
    await settle();

    connectPlans.push("unreachable", "unreachable");
    graceStream.disconnect();
    socket.disconnect();
    await settle();
    useModel(SARVAM);
    await switchTo("hi");
    await answerSarvamReplays(harness, [
      [ada, "1", "Ada in Hindi."],
      [grace, "2", "Grace in Hindi."],
    ]);
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([["Ada in Hindi.", "ada"], ["Grace in Hindi.", "grace"]]);
  });
});

describe("Sarvam: speech evidence belongs to its own turn", () => {
  it("two turns that start in the same millisecond each keep their own speech", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, lane, start, speak, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    await endTurn(ada);
    socket.emit(sarvamFinal("one", "First."));
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await speak(ada);
    await endTurn(ada);
    await speak(grace);
    await endTurn(grace);
    (await lane(ada)).emit(sarvamSpeechStart());
    (await lane(grace)).emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([["First.", "ada"], [GAP, "ada"], [GAP, "grace"]]);
  });

  it("two turns before a delayed speech signal each keep their own audio, so the first final leaves the second's to replay", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, lane, start, speak, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(grace);
    socket.emit(sarvamSpeechStart());
    await endTurn(grace);
    socket.emit(sarvamFinal("zero", "First."));
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await speak(ada);
    const one = await lane(ada);
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(300);
    await speak(ada);
    const two = await lane(ada);
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(400);
    one.emit(sarvamSpeechStart());
    one.emit(sarvamFinal("one", "Ada one."));
    await vi.advanceTimersByTimeAsync(SETTLE);
    two.emit(sarvamSpeechStart());
    await settle();

    two.disconnect();
    await settle();
    const replacement = await lane(ada);
    expect(speechSent(replacement)).toBe(1);
    replacement.emit(sarvamSpeechStart());
    replacement.emit(sarvamFinal("two", "Ada two."));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(speakers(room.segments)).toEqual([["First.", "grace"], ["Ada one.", "ada"], ["Ada two.", "ada"]]);
  });

  it("an end-of-speech signal that comes after the next turn's audio leaves that turn its speech", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, lane, start, speak, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(ada);
    socket.emit(sarvamSpeechStart());
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(300);
    await speak(grace);
    await endTurn(grace);
    socket.emit(sarvamSpeechEnd());
    socket.emit(sarvamFinal("one", "First."));
    (await lane(grace)).emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([["First.", "ada"], [GAP, "grace"]]);
  });
});

describe("OpenAI: a stream that stops answering is replaced", () => {
  it("a turn no stream answers, even after its replay, ends as a gap", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, endTurn, savedTexts } = await rig(OPENAI);
    await start("en");
    await speak(ada);
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT + 1_000);
    expect(providerSockets()).toHaveLength(2);
    expect(speechSent(providerSockets()[1])).toBe(1);
    expect(savedTexts()).toEqual([]);

    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT + 1_000);
    expect(savedTexts()).toEqual([GAP]);
    expect(providerSockets()).toHaveLength(2);
  });

  it("trimming finished lines never stops the watch that replaces a stream that stopped answering", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, endTurn, savedTexts } = await transcriptRoomRig(lookup, OPENAI, {
      TRANSCRIPT_MAX_SEGMENTS: "1",
    });
    await start("en");
    const [socket] = providerSockets();
    for (const [itemId, words] of [["a", "Ada."], ["b", "Bea."]]) {
      await speak(ada);
      await endTurn(ada);
      socket.emit(openAiCommitted(itemId));
      socket.emit(openAiFinal(itemId, words));
    }
    await speak(grace);
    await endTurn(grace);
    await settle();
    expect(savedTexts()).toEqual(["Bea."]);

    const graceStream = providerSockets()[1];
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT + 1_000);
    expect(graceStream.closed).toBe(true);
    expect(speechSent(providerSockets()[2])).toBe(1);
  });

  it("late answers for trimmed lines show nothing and never take the speaker's next turn", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, start, speak, endTurn, broadcastFinals } = await transcriptRoomRig(lookup, OPENAI, {
      TRANSCRIPT_MAX_SEGMENTS: "1",
    });
    await start("en");
    const [socket] = providerSockets();
    for (const itemId of ["a", "b", "c"]) {
      await speak(ada);
      await endTurn(ada);
      socket.emit(openAiCommitted(itemId));
      socket.emit(openAiFinal(itemId, `${itemId} answered.`));
    }
    await speak(ada);
    await endTurn(ada);

    socket.emit(openAiFinal("a", "Late again."));
    socket.emit(openAiCommitted("d"));
    socket.emit(openAiFinal("d", "Ada again."));
    await settle();

    expect(broadcastFinals()).not.toContain("Late again.");
    expect(speakers(room.segments)).toEqual([["Ada again.", "ada"]]);
  });
});

describe("replay audio stays within one shared limit", () => {
  it("a speaker nobody answers keeps only the newest audio, up to the limit", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, retainedAudioBytes } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    const chunks = Math.ceil((1.25 * REPLAY_AUDIO_LIMIT) / AUDIO.speech.length);
    for (let index = 0; index < chunks; index += 1) {
      await speak(ada);
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(retainedAudioBytes()).toBeLessThanOrEqual(REPLAY_AUDIO_LIMIT);
    expect(retainedAudioBytes()).toBeGreaterThan(REPLAY_AUDIO_LIMIT - AUDIO.speech.length);

    socket.disconnect();
    await vi.advanceTimersByTimeAsync(1_000);
    const replayed = speechSent(providerSockets()[1]);
    expect(replayed * AUDIO.speech.length).toBeLessThanOrEqual(REPLAY_AUDIO_LIMIT);
    expect(replayed).toBeGreaterThan(0);
  });
});

describe("Sol: one line model across connections", () => {
  it("OpenAI: an unanswered turn keeps its audio for one replay, and shows nothing until something answers it", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, start, speak, endTurn, savedTexts, viewerTranscript } = await rig(OPENAI);
    await start("en");
    await speak(ada);
    await endTurn(ada);
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT + 1_000);
    expect(savedTexts()).toEqual([]);

    const replacement = providerSockets().at(-1)!;
    expect(providerSockets()).toHaveLength(2);
    expect(replacement.sentTypes().filter((type) => type === "input_audio_buffer.commit")).toHaveLength(1);
    replacement.emit(openAiCommitted("r"));
    replacement.emit(openAiFinal("r", "Recovered."));
    await settle();

    expect(savedTexts()).toEqual(["Recovered."]);
    expect(viewerTranscript().segments.map(({ text }) => text)).toEqual(["Recovered."]);
  });

  it("Sarvam: replayed lines are answered in the order they were sent, whatever our check hears in them", async () => {
    vi.useFakeTimers();
    quiet();
    const harness = await rig(OPENAI);
    const { room, providerSockets, connectPlans, start, switchTo, useModel, speak, sendAudio, endTurn } = harness;
    await start("en");
    const [socket] = providerSockets();
    await sendAudio("whisper", ada);
    await endTurn(ada);
    socket.emit(openAiCommitted("a"));
    socket.emit(openAiDelta("a", "Ada so far"));
    await speak(grace);
    await endTurn(grace);
    const graceStream = await harness.lane(grace);
    graceStream.emit(openAiCommitted("g"));
    await settle();

    connectPlans.push("unreachable", "unreachable");
    graceStream.disconnect();
    socket.disconnect();
    await settle();
    useModel(SARVAM);
    await switchTo("hi");
    for (const [speaker, requestId, text] of [[ada, "1", "Ada in Hindi."], [grace, "2", "Grace in Hindi."]] as const) {
      const sarvam = await harness.lane(speaker);
      sarvam.emit(sarvamSpeechStart());
      sarvam.emit(sarvamSpeechEnd());
      sarvam.emit(sarvamFinal(requestId, text));
      await vi.advanceTimersByTimeAsync(SETTLE + 50);
    }
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([["Ada in Hindi.", "ada"], ["Grace in Hindi.", "grace"]]);
  });

  it("Sarvam: a final with no end-of-speech signal takes the rest of its speech, so the next signal keeps its own speaker", async () => {
    vi.useFakeTimers();
    quiet();
    const { room, providerSockets, lane, start, speak, endTurn } = await rig(SARVAM);
    await start("hi");
    const [socket] = providerSockets();
    await speak(grace);
    socket.emit(sarvamSpeechStart());
    socket.emit(sarvamSpeechEnd());
    socket.emit(sarvamFinal("setup", "Setup."));
    await endTurn(grace);
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await speak(ada);
    const adaLane = await lane(ada);
    adaLane.emit(sarvamSpeechStart());
    await vi.advanceTimersByTimeAsync(200);
    await speak(ada);
    adaLane.emit(sarvamFinal("early", "Already final."));
    await endTurn(ada);
    await speak(grace);
    const graceLane = await lane(grace);
    graceLane.emit(sarvamSpeechStart());
    await endTurn(grace);
    graceLane.emit(sarvamSpeechEnd());
    graceLane.emit(sarvamFinal("grace", "Grace owns this."));
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.segments)).toEqual([
      ["Setup.", "grace"],
      ["Already final.", "ada"],
      ["Grace owns this.", "grace"],
    ]);
  });

  it("owed lines and audio buffered while reconnecting share one limit", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, connectPlans, start, speak, endTurn, heldAudioBytes } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    const chunks = Math.ceil((0.6 * REPLAY_AUDIO_LIMIT) / AUDIO.speech.length);
    for (let index = 0; index < chunks; index += 1) {
      await speak(ada);
      await vi.advanceTimersByTimeAsync(20);
    }
    await endTurn(ada);
    socket.emit(openAiCommitted("a"));
    connectPlans.push(...Array<"unreachable">(30).fill("unreachable"));
    socket.disconnect();
    await settle();
    for (let index = 0; index < chunks; index += 1) {
      await speak(grace);
      await vi.advanceTimersByTimeAsync(20);
    }

    expect(heldAudioBytes()).toBeLessThanOrEqual(REPLAY_AUDIO_LIMIT);
    expect(heldAudioBytes()).toBeGreaterThan(REPLAY_AUDIO_LIMIT - AUDIO.speech.length);
  });

  it("a line its provider ends with an empty final is let go at once", async () => {
    vi.useFakeTimers();
    const { providerSockets, start, sendAudio, endTurn, savedTexts, retainedLineState } = await rig(OPENAI);
    await start("en");
    const [socket] = providerSockets();
    for (let index = 0; index < 50; index += 1) {
      await sendAudio("silence", ada);
      await endTurn(ada);
      socket.emit(openAiCommitted(`i${index}`));
      socket.emit(openAiFinal(`i${index}`, ""));
      await vi.advanceTimersByTimeAsync(1_000);
    }

    expect(savedTexts()).toEqual([]);
    expect(retainedLineState().lines).toBe(0);
  });
});

describe("Sarvam: one turn is one line, whatever Sarvam's signals inside it", () => {
  it("a turn Sarvam answers in parts is one line, and a reconnect before its last answer keeps the parts with a gap marker", async () => {
    vi.useFakeTimers();
    quiet();
    const { providerSockets, lane, start, speak, sendAudio, endTurn, savedTexts } = await rig(SARVAM);
    await start("hi");
    const [first] = providerSockets();
    await speak(ada);
    first.emit(sarvamSpeechStart());
    await endTurn(ada);
    first.emit(sarvamFinal("zero", "First."));
    await vi.advanceTimersByTimeAsync(SETTLE + 500);

    await speak(grace);
    const socket = await lane(grace);
    socket.emit(sarvamSpeechStart());
    for (const _ of [1, 2, 3, 4]) {
      await vi.advanceTimersByTimeAsync(200);
      await sendAudio("silence", grace);
    }
    await vi.advanceTimersByTimeAsync(200);
    await speak(grace);
    socket.emit(sarvamFinal("one", "Grace one."));
    socket.emit(sarvamSpeechStart());
    await endTurn(grace);

    socket.disconnect();
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);
    expect(providerSockets().filter((each) => each !== socket && each !== first).reduce((sum, each) => sum + speechSent(each), 0)).toBe(0);
    expect(savedTexts()).toEqual(["First.", `Grace one. ${GAP}`]);
  });
});

describe("Greptile: ended-line cleanup keeps the line being shown", () => {
  it("a late final still fills a gap that ended in the same millisecond as a silent line, with a one-line cap", async () => {
    vi.useFakeTimers();
    quiet();
    const room = await transcriptRoomRig(lookup, SARVAM, { TRANSCRIPT_MAX_SEGMENTS: "1" });
    await room.start("hi");
    await room.sendAudio("silence", grace);
    await room.speak(ada);
    const silent = await room.lane(grace);
    const heard = await room.lane(ada);
    await room.endTurn(grace);
    await room.endTurn(ada);
    for (const socket of [silent, heard]) {
      socket.emit(sarvamSpeechStart());
      socket.emit(sarvamFinal("empty", ""));
    }
    await vi.advanceTimersByTimeAsync(3_000);
    expect(room.savedTexts()).toEqual([GAP]);

    heard.emit(sarvamSpeechStart());
    heard.emit(sarvamFinal("late", "Late words."));
    await vi.advanceTimersByTimeAsync(3_000);

    expect(speakers(room.room.segments)).toEqual([["Late words.", "ada"]]);
    expect(speakers(room.viewerTranscript().segments)).toEqual([["Late words.", "ada"]]);
  });
});

describe("Greptile: Sarvam answers and owed slots", () => {
  it("keeps a second identical answer under a reused request id when it answers a later utterance", async () => {
    vi.useFakeTimers();
    quiet();
    const room = await rig(SARVAM);
    await room.start("hi");
    for (const text of ["Yes.", "Yes.", "Ada again."]) {
      await room.speak(ada);
      const turn = await room.lane(ada);
      turn.emit(sarvamSpeechStart());
      await room.endTurn(ada);
      turn.emit(sarvamFinal("shared", text));
      await vi.advanceTimersByTimeAsync(SETTLE + 600);
    }
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.room.segments)).toEqual([
      ["Yes.", "ada"],
      ["Yes.", "ada"],
      ["Ada again.", "ada"],
    ]);
  });

  it("still ignores an answer Sarvam sends twice for the same waiting line", async () => {
    vi.useFakeTimers();
    quiet();
    const room = await rig(SARVAM);
    await room.start("hi");
    const [socket] = room.providerSockets();
    await room.speak(ada);
    socket.emit(sarvamSpeechStart());
    await room.endTurn(ada);
    socket.emit(sarvamFinal("shared", "Yes."));
    socket.emit(sarvamFinal("shared", "Yes."));
    await vi.advanceTimersByTimeAsync(SETTLE + 600);
    await room.speak(ada);
    const again = await room.lane(ada);
    again.emit(sarvamSpeechStart());
    await room.endTurn(ada);
    again.emit(sarvamFinal("shared", "Ada again."));
    await settle();
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(speakers(room.room.segments)).toEqual([
      ["Yes.", "ada"],
      ["Ada again.", "ada"],
    ]);
  });

  it("a connection that signals speech but never answers is replaced at each deadline, so every turn ends as its own gap", async () => {
    vi.useFakeTimers();
    quiet();
    const room = await rig(SARVAM);
    await room.start("hi");
    let mostOpen = 0;
    for (let utterance = 0; utterance < 40; utterance += 1) {
      const speaker = utterance % 2 === 0 ? ada : grace;
      await room.speak(speaker);
      const socket = await room.lane(speaker).catch(() => null);
      socket?.emit(sarvamSpeechStart());
      await room.endTurn(speaker);
      await vi.advanceTimersByTimeAsync(DEADLINE / 2);
      mostOpen = Math.max(mostOpen, room.providerSockets().filter(({ closed }) => !closed).length);
    }
    await vi.advanceTimersByTimeAsync(DEADLINE + 100);

    expect(mostOpen).toBeLessThanOrEqual(2);
    expect(room.savedTexts()).toEqual(Array.from({ length: 40 }, () => GAP));
  });
});
