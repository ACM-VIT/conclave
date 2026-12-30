import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SARVAM_MAX_LANES,
  TRANSCRIPTION_LINE_DEADLINE_MS,
  TRANSCRIPTION_GAP_MARKER,
} from "../transcript-worker/src/constants";
import type { Env } from "../transcript-worker/src/types";
import {
  OPENAI,
  SARVAM,
  openAiCommitted,
  openAiDelta,
  openAiFinal,
  sarvamFinal,
  seeded,
  settle,
  transcriptRoomRig,
} from "./transcript-room-rig";

const SARVAM_WINDOW_SETTLE_MS = 2_500;
const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("@conclave/ai/room-server", async (original) => ({
  ...(await original<typeof import("@conclave/ai/room-server")>()),
  fetchRoomAiEnvironment: lookup,
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const fixture = (transcriptModel: string, env: Partial<Env> = {}) =>
  transcriptRoomRig(lookup, transcriptModel, env);

const fullSarvamRoom = async () => {
  const rig = await fixture(SARVAM);
  await rig.start("hi");
  const oldSpeakers = Array.from({ length: SARVAM_MAX_LANES }, (_, i) => ({
    userId: `old-${i}`, displayName: `Old speaker ${i}`,
  }));
  for (const speaker of oldSpeakers) {
    await rig.speak(speaker);
    await settle();
  }
  const oldSockets = rig.providerSockets();
  expect(oldSockets).toHaveLength(SARVAM_MAX_LANES);
  for (const socket of oldSockets) expect(socket.sent).toHaveLength(1);
  return { ...rig, oldSpeakers, oldSockets };
};

describe("switching the caption language keeps speech the old provider already has", () => {
  it("flushes saturated Sarvam turns, then replays new audio when the first old final frees a slot", async () => {
    vi.useFakeTimers();
    const { room, providerSockets, switchTo, speak, endTurn, savedTexts, oldSockets } = await fullSarvamRoom();

    const switched = switchTo("ta");
    await settle();
    const newSpeaker = { userId: "new", displayName: "New speaker" };
    await speak(newSpeaker);
    await endTurn(newSpeaker);
    expect(providerSockets()).toEqual(oldSockets);
    for (const socket of oldSockets) {
      expect(socket.closed).toBe(false);
      expect(socket.sentTypes().at(-1)).toBe("flush");
    }

    oldSockets[0].emit(sarvamFinal("old-first", "First old final."));
    await settle();
    expect(room.session).toMatchObject({ status: "live", language: "ta" });
    await switched;
    const replacement = providerSockets().at(-1)!;
    expect(replacement).not.toBe(oldSockets.at(-1));
    expect(new URL(replacement.url).searchParams.get("language-code")).toBe("ta-IN");
    expect(replacement.sent).toHaveLength(2);
    expect(replacement.sentTypes().at(-1)).toBe("flush");
    expect(providerSockets().filter((socket) => !socket.closed)).toHaveLength(SARVAM_MAX_LANES);
    replacement.emit(sarvamFinal("new", "New language final."));
    oldSockets[1].emit(sarvamFinal("old-later", "Later old final."));
    await settle();

    expect(savedTexts()).toEqual(["First old final.", "Later old final.", "New language final."]);
  });

  it("leaves an old Sarvam turn live during the switch if a finished turn can free a slot", async () => {
    vi.useFakeTimers();
    const { switchTo, speak, endTurn, connectPlans, oldSpeakers, oldSockets } = await fullSarvamRoom();
    await endTurn(oldSpeakers[0]);
    oldSockets[0].emit(sarvamFinal("old-first", "First old final."));
    await settle();
    connectPlans.push({ lateMs: 500 });

    const switched = switchTo("ta");
    await settle();
    expect(oldSockets[0].closed).toBe(true);
    await speak(oldSpeakers[1]);
    expect(oldSockets[1].sent).toHaveLength(2);
    expect(oldSockets[1].sentTypes()).not.toContain("flush");

    await vi.advanceTimersByTimeAsync(500);
    await switched;
    expect(oldSockets[1].sentTypes().at(-1)).toBe("flush");
  });
  it("Sarvam: saves a final that arrives after the switch with no partial before it", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, savedTexts } = await fixture(SARVAM);
    await start("hi");
    const before = sockets[0];
    await speak();

    await switchTo("ta");
    expect(before.closed).toBe(false);
    expect(before.sentTypes().at(-1)).toBe("flush");
    before.emit({ type: "data", data: { transcript: "Friday at noon", request_id: "utterance" } });
    await vi.advanceTimersByTimeAsync(SARVAM_WINDOW_SETTLE_MS);

    expect(savedTexts()).toEqual(["Friday at noon"]);
    expect(before.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(10_100);
    expect(before.closed).toBe(true);
  });

  it("OpenAI: saves a sentence the provider acknowledged before sending any of its text", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_1"));
    before.emit(openAiDelta("item_1", "First sentence"));
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_2"));
    await settle();

    await switchTo("hi");
    before.emit(openAiFinal("item_1", "First sentence."));
    before.emit(openAiDelta("item_2", "Second"));
    before.emit(openAiFinal("item_2", "Second sentence."));
    await settle();

    expect(savedTexts()).toEqual(["First sentence.", "Second sentence."]);
    expect(before.closed).toBe(true);
  });

  it("OpenAI: asks the old provider to transcribe audio it had not been asked about yet", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();

    await switchTo("hi");
    expect(before.sentTypes()).toContain("input_audio_buffer.commit");
    before.emit(openAiCommitted("item_tail"));
    before.emit(openAiFinal("item_tail", "The last few words."));
    await settle();

    expect(savedTexts()).toEqual(["The last few words."]);
  });

  it("never lets the drain timeout replace a later final with an older partial", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_1"));
    before.emit(openAiDelta("item_1", "Friday"));
    await settle();

    await switchTo("hi");
    await speak();
    await endTurn();
    sockets[1].emit(openAiCommitted("item_1"));
    sockets[1].emit(openAiFinal("item_1", "Friday at noon"));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(savedTexts()).toEqual(["Friday at noon"]);

    await vi.advanceTimersByTimeAsync(TRANSCRIPTION_LINE_DEADLINE_MS);
    expect(savedTexts()).toEqual([`Friday ${TRANSCRIPTION_GAP_MARKER}`, "Friday at noon"]);
  });

  it("saves what was on screen when the old provider never finishes", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_1"));
    before.emit(openAiDelta("item_1", "Friday"));
    await settle();

    await switchTo("hi");
    await vi.advanceTimersByTimeAsync(TRANSCRIPTION_LINE_DEADLINE_MS + 100);

    expect(savedTexts()).toEqual([`Friday ${TRANSCRIPTION_GAP_MARKER}`]);
    expect(before.closed).toBe(true);
  });
});

describe("drain cases reproduced across review rounds", () => {
  it("Sarvam: keeps the old socket open for a second answer to the flushed turn, and joins it to that turn's line", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, savedTexts } = await fixture(SARVAM);
    await start("hi");
    const before = sockets[0];
    await speak();

    await switchTo("ta");
    before.emit(sarvamFinal("first", "First utterance."));
    await settle();
    expect(before.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    before.emit(sarvamFinal("second", "Second utterance."));
    await vi.advanceTimersByTimeAsync(SARVAM_WINDOW_SETTLE_MS);

    expect(savedTexts()).toEqual(["First utterance. Second utterance."]);
    await vi.advanceTimersByTimeAsync(9_100 - SARVAM_WINDOW_SETTLE_MS);
    expect(before.closed).toBe(true);
  });

  it("drains each replaced provider on its own when the language changes twice", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const english = sockets[0];
    await speak();
    await endTurn();
    english.emit(openAiCommitted("en_1"));
    english.emit(openAiDelta("en_1", "English words"));
    await settle();

    await switchTo("hi");
    const hindi = sockets[1];
    await speak();
    await endTurn();
    hindi.emit(openAiCommitted("hi_1"));
    hindi.emit(openAiDelta("hi_1", "Hindi words"));
    await settle();
    await switchTo("ta");
    expect(english.closed).toBe(false);

    english.emit(openAiFinal("en_1", "English words, finished."));
    hindi.emit(openAiFinal("hi_1", "Hindi words, finished."));
    await settle();

    expect(savedTexts()).toEqual(["English words, finished.", "Hindi words, finished."]);
    expect([english.closed, hindi.closed]).toEqual([true, true]);
  });

  it("keeps earlier speech earlier when the old provider's text arrives after the new one's", async () => {
    vi.useFakeTimers();
    const { room, sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("old_1"));
    await settle();

    await switchTo("hi");
    const after = sockets[1];
    await speak();
    await endTurn();
    after.emit(openAiCommitted("new_1"));
    after.emit(openAiFinal("new_1", "After the switch."));
    await vi.advanceTimersByTimeAsync(500);
    before.emit(openAiFinal("old_1", "Before the switch."));
    await settle();

    expect(savedTexts()).toEqual(["Before the switch.", "After the switch."]);
    const [earlier, later] = room.segments;
    expect(earlier.startMs).toBeLessThanOrEqual(later.startMs);
  });

  it("saves and broadcasts a repeated final only once", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts, broadcastFinals } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("a"));
    await speak();
    await endTurn();
    before.emit(openAiCommitted("b"));
    await settle();

    await switchTo("hi");
    before.emit(openAiFinal("a", "Line a."));
    before.emit(openAiFinal("a", "Line a."));
    before.emit(openAiFinal("b", "Line b."));
    await settle();

    expect(savedTexts()).toEqual(["Line a.", "Line b."]);
    expect(broadcastFinals()).toEqual(["Line a.", "Line b."]);
  });

  it("keeps draining words in the saved snapshot so a worker rollback does not lose them", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, lastSnapshotTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_1"));
    before.emit(openAiDelta("item_1", "Friday at noon"));
    await settle();

    await switchTo("hi");
    await settle();

    expect(lastSnapshotTexts()).toContain("Friday at noon");
  });

  it("saves words a replaced provider first shows after the switch, so a restart keeps them", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, lastSnapshotTexts, lastSnapshotSegment, restartedTexts } =
      await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("late_partial"));
    await settle();

    await switchTo("hi");
    before.emit(openAiDelta("late_partial", "Shown after the switch"));
    await settle();

    expect(lastSnapshotTexts()).toContain("Shown after the switch");
    expect(lastSnapshotSegment("Shown after the switch")).toMatchObject({ isFinal: true });
    expect(await restartedTexts()).toEqual(["Shown after the switch"]);
  });

  it("saves each new word of a draining line as it is shown", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, restartedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_1"));
    before.emit(openAiDelta("item_1", "Friday"));
    await settle();

    await switchTo("hi");
    before.emit(openAiDelta("item_1", " at noon"));
    await settle();

    expect(await restartedTexts()).toEqual(["Friday at noon"]);
  });

  it("keeps every drained line in each snapshot while the drain finishes", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, restartedTexts, snapshotCount } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    for (const [itemId, text] of [["item_1", "First line"], ["item_2", "Second line"]]) {
      await speak();
      await endTurn();
      before.emit(openAiCommitted(itemId));
      before.emit(openAiDelta(itemId, text));
      await settle();
    }

    await switchTo("hi");
    const finishing = snapshotCount();
    await vi.advanceTimersByTimeAsync(TRANSCRIPTION_LINE_DEADLINE_MS + 100);

    expect(snapshotCount()).toBeGreaterThan(finishing);
    expect(await restartedTexts(finishing)).toEqual([`First line ${TRANSCRIPTION_GAP_MARKER}`, "Second line"]);
    expect(await restartedTexts()).toEqual([`First line ${TRANSCRIPTION_GAP_MARKER}`, `Second line ${TRANSCRIPTION_GAP_MARKER}`]);
    expect(before.closed).toBe(true);
  });

  it("keeps commit order when only the later commit had a partial before the switch", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts, lastSnapshotTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("first"));
    await speak();
    await endTurn();
    before.emit(openAiCommitted("second"));
    before.emit(openAiDelta("second", "Second"));
    await settle();

    await switchTo("hi");
    before.emit(openAiDelta("first", "First"));
    await settle();
    expect(lastSnapshotTexts()).toEqual(["First", "Second"]);
    before.emit(openAiFinal("second", "Second."));
    before.emit(openAiFinal("first", "First."));
    await settle();

    expect(savedTexts()).toEqual(["First.", "Second."]);
  });

  it("orders reverse-arriving finals across three switches and closes every old socket", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, stop, savedTexts } = await fixture(OPENAI);
    await start("en");
    for (const [index, language] of ["en", "hi", "ta", "en"].entries()) {
      if (index > 0) await switchTo(language);
      await speak();
      await endTurn();
      sockets[index].emit(openAiCommitted(`item_${index}`));
      await settle();
      await vi.advanceTimersByTimeAsync(100);
    }
    for (const index of [3, 2, 0, 1]) {
      sockets[index].emit(openAiFinal(`item_${index}`, `spoken-${index}`));
      await settle();
    }

    expect(savedTexts()).toEqual(["spoken-0", "spoken-1", "spoken-2", "spoken-3"]);
    expect(sockets.map(({ closed }) => closed)).toEqual([true, true, true, false]);
    await stop();
    expect(sockets.every(({ closed }) => closed)).toBe(true);
  });

  it("Sarvam: keeps a tail answered after the switch on the line of the turn it belongs to", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, savedTexts } = await fixture(SARVAM);
    await start("hi");
    const before = sockets[0];
    await speak();
    await speak();
    before.emit(sarvamFinal("turn1", "Turn one."));
    await settle();

    await switchTo("ta");
    expect(before.closed).toBe(false);
    before.emit(sarvamFinal("turn2", "Turn two."));
    await vi.advanceTimersByTimeAsync(SARVAM_WINDOW_SETTLE_MS);

    expect(savedTexts()).toEqual(["Turn one. Turn two."]);
  });

  it("Sarvam: ends three drains with unanswered flushes at their deadlines", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sockets, start, switchTo, speak, stop, savedTexts } = await fixture(SARVAM);
    await start("hi");
    for (const language of ["ta", "bn", "en"]) {
      await speak();
      await switchTo(language);
    }
    expect(sockets.map(({ closed }) => closed)).toEqual([false, false, false, false]);

    await vi.advanceTimersByTimeAsync(10_001);
    expect(sockets.map(({ closed }) => closed)).toEqual([false, false, false, false]);
    await vi.advanceTimersByTimeAsync(TRANSCRIPTION_LINE_DEADLINE_MS);
    expect(sockets.slice(0, 3).map(({ closed }) => closed)).toEqual([true, true, true]);
    expect(savedTexts()).toEqual([TRANSCRIPTION_GAP_MARKER, TRANSCRIPTION_GAP_MARKER, TRANSCRIPTION_GAP_MARKER]);
    await stop();
    expect(sockets.every(({ closed }) => closed)).toBe(true);
  });
});

describe("Sarvam drains until 10 s after its last audio", () => {
  it.each([
    [0.75, "before"],
    [2.5, "before"],
    [3.001, "before"],
    [4.2, "before"],
    [6.5, "before"],
    [0.75, "after"],
    [2.5, "after"],
    [3.001, "after"],
    [4.2, "after"],
    [6.5, "after"],
  ])(
    "keeps a second utterance %s s after the first, which arrived %s the switch",
    async (gapSeconds, firstArrives) => {
      vi.useFakeTimers();
      const { sockets, start, switchTo, speak, savedTexts } = await fixture(SARVAM);
      await start("hi");
      const before = sockets[0];
      await speak();
      const spokeAt = Date.now();

      if (firstArrives === "before") {
        before.emit(sarvamFinal("first", "First utterance."));
        await settle();
      }
      await switchTo("ta");
      if (firstArrives === "after") {
        before.emit(sarvamFinal("first", "First utterance."));
        await settle();
      }
      await vi.advanceTimersByTimeAsync(gapSeconds * 1_000);
      expect(before.closed).toBe(false);
      before.emit(sarvamFinal("second", "Second utterance."));
      await vi.advanceTimersByTimeAsync(SARVAM_WINDOW_SETTLE_MS);

      expect(savedTexts()).toEqual(["First utterance. Second utterance."]);
      await vi.advanceTimersByTimeAsync(Math.max(0, spokeAt + 10_100 - Date.now()));
      expect(before.closed).toBe(true);
    },
  );
});

describe("order inside a replaced provider", () => {
  it("keeps commit order when the old provider's finals arrive reversed", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("first"));
    await speak();
    await endTurn();
    before.emit(openAiCommitted("second"));
    await settle();

    await switchTo("hi");
    before.emit(openAiFinal("second", "Second."));
    before.emit(openAiFinal("first", "First."));
    await settle();

    expect(savedTexts()).toEqual(["First.", "Second."]);
  });

  it("keeps commit order for commits acknowledged after the switch", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    await speak();
    await endTurn();

    await switchTo("hi");
    before.emit(openAiCommitted("first"));
    before.emit(openAiCommitted("second"));
    before.emit(openAiFinal("second", "Second."));
    before.emit(openAiFinal("first", "First."));
    await settle();

    expect(savedTexts()).toEqual(["First.", "Second."]);
  });
});

const openAiItemFailed = (itemId: string) => ({
  type: "conversation.item.input_audio_transcription.failed",
  item_id: itemId,
  error: { message: "This item could not be transcribed" },
});

describe("one utterance the provider cannot transcribe fails only that utterance", () => {
  it("OpenAI: the old provider keeps finishing the next utterance after the switch", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    for (const itemId of ["item_1", "item_2"]) {
      await speak();
      await endTurn();
      before.emit(openAiCommitted(itemId));
    }
    before.emit(openAiDelta("item_1", "First half"));
    await settle();

    await switchTo("hi");
    before.emit(openAiItemFailed("item_1"));
    await settle();
    expect(before.closed).toBe(false);
    before.emit(openAiFinal("item_2", "Second sentence."));
    await settle();

    expect(savedTexts()).toEqual([`First half ${TRANSCRIPTION_GAP_MARKER}`, "Second sentence."]);
    expect(before.closed).toBe(true);
  });
});

describe("drain lifetime", () => {
  it("closes the old socket at its lines' deadline even while the snapshot write is slow", async () => {
    vi.useFakeTimers();
    const { room, sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_1"));
    before.emit(openAiDelta("item_1", "Friday"));
    await settle();

    await switchTo("hi");
    await settle();
    const storage = (room as unknown as { state: { storage: { put: (key: string, value: unknown) => Promise<void> } } }).state.storage;
    const put = storage.put.bind(storage);
    const held: Array<() => void> = [];
    storage.put = (key, value) =>
      new Promise<void>((resolve) => {
        held.push(() => void put(key, value).then(resolve));
      });
    await vi.advanceTimersByTimeAsync(TRANSCRIPTION_LINE_DEADLINE_MS + 100);
    expect(before.closed).toBe(true);
    expect(savedTexts()).toEqual([`Friday ${TRANSCRIPTION_GAP_MARKER}`]);
    storage.put = put;
    for (const release of held) release();
    await settle();
  });

  it("Sarvam: a replaced provider that never answers stays open past the quiet window and ends its line as a gap", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sockets, start, switchTo, speak, savedTexts } = await fixture(SARVAM);
    await start("hi");
    const before = sockets[0];
    await speak();

    await switchTo("ta");
    await vi.advanceTimersByTimeAsync(10_100);
    expect(before.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(TRANSCRIPTION_LINE_DEADLINE_MS - 10_000);
    expect(before.closed).toBe(true);
    expect(savedTexts()).toEqual([TRANSCRIPTION_GAP_MARKER]);
  });

  it("stopping notes ends every drain and ignores what the old provider sends after", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, stop, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("item_1"));
    before.emit(openAiDelta("item_1", "Half a sentence"));
    await settle();

    await switchTo("hi");
    await stop();
    expect(before.closed).toBe(true);
    before.emit(openAiFinal("item_1", "Half a sentence, finished."));
    await vi.advanceTimersByTimeAsync(15_000);

    expect(savedTexts()).toEqual([]);
  });
});

describe("the language a session reports", () => {
  it("tells clients the exact code each provider is sent by default, unknown for auto-detect", async () => {
    const hindi = await fixture(OPENAI, { TRANSCRIPT_SARVAM_LANGUAGE_CODE: "hi-IN" });
    expect((await hindi.viewerSnapshot())?.captionLanguageDefaults).toEqual({
      openai: "en",
      sarvam: "hi-IN",
    });

    const auto = await fixture(OPENAI, { TRANSCRIPT_SARVAM_LANGUAGE_CODE: "unknown" });
    expect((await auto.viewerSnapshot())?.captionLanguageDefaults).toEqual({
      openai: "en",
      sarvam: "unknown",
    });
  });

  it("reports the operator's Sarvam language for a client that names none, and keeps it on a web resume", async () => {
    vi.useFakeTimers();
    const { room, sockets, start, switchTo } = await fixture(SARVAM, {
      TRANSCRIPT_SARVAM_LANGUAGE_CODE: "hi-IN",
    });
    await start();
    expect(room.session).toMatchObject({ language: "hi", languageChosen: false });

    await switchTo();
    expect(room.session).toMatchObject({ language: "hi", languageChosen: false });
    const urls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([url]) =>
      new URL(String(url)).searchParams.get("language-code"),
    );
    expect(urls).toEqual(["hi-IN", "hi-IN"]);
    void sockets;
  });

  it("resumes in the deployment default, not chosen, when the client asks for the default", async () => {
    vi.useFakeTimers();
    const { room, start, switchTo } = await fixture(OPENAI);
    await start("hi");
    expect(room.session).toMatchObject({ language: "hi", languageChosen: true });

    await switchTo(null);
    expect(room.session).toMatchObject({ language: "en", languageChosen: false });
    await switchTo();
    expect(room.session).toMatchObject({ language: "en", languageChosen: false });
  });

  it("Sarvam: goes back to auto-detect when the client asks for the default", async () => {
    vi.useFakeTimers();
    const { room, start, switchTo } = await fixture(SARVAM, { TRANSCRIPT_SARVAM_LANGUAGE_CODE: "unknown" });
    await start("hi");
    expect(room.session).toMatchObject({ language: "hi", languageChosen: true });

    await switchTo(null);
    expect(room.session?.language).toBeUndefined();
    expect(room.session?.languageChosen).toBe(false);
    const codes = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([url]) =>
      new URL(String(url)).searchParams.get("language-code"),
    );
    expect(codes).toEqual(["hi-IN", "unknown"]);
  });

  it("Sarvam: a client that names no language keeps the deployment locale, as before", async () => {
    vi.useFakeTimers();
    const { room, start, switchTo } = await fixture(SARVAM, { TRANSCRIPT_TRANSCRIPTION_LOCALE: "ta-IN" });
    await start();
    await switchTo();

    const codes = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([url]) =>
      new URL(String(url)).searchParams.get("language-code"),
    );
    expect(codes).toEqual(["ta-IN", "ta-IN"]);
    expect(room.session).toMatchObject({ language: "ta", languageChosen: false });
  });

  it("reports no fixed language when the operator's Sarvam code is auto-detect", async () => {
    vi.useFakeTimers();
    const { room, start } = await fixture(SARVAM, { TRANSCRIPT_SARVAM_LANGUAGE_CODE: "unknown" });
    await start();

    expect(room.session?.language).toBeUndefined();
  });
});


const shuffled = <T,>(items: T[], random: () => number) => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
};

describe("caption lines across a switch keep commit order", () => {
  it.each(Array.from({ length: 300 }, (_, index) => index + 1))("seed %i", async (seed) => {
    vi.useFakeTimers();
    const random = seeded(seed);
    const { sockets, start, switchTo, speak, endTurn, savedTexts, broadcastPlacesByWords } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    const oldIds = Array.from({ length: 1 + Math.floor(random() * 5) }, (_, index) => `old_${index}`);
    const ackedBeforeSwitch = Math.floor(random() * (oldIds.length + 1));
    for (const _ of oldIds) {
      await speak();
      await endTurn();
    }
    const acked = new Set<string>();
    const finished = new Set<string>();
    for (const id of oldIds.slice(0, ackedBeforeSwitch)) {
      before.emit(openAiCommitted(id));
      acked.add(id);
    }
    for (const id of shuffled([...acked], random)) {
      const state = random();
      if (state < 0.75) before.emit(openAiDelta(id, `${id} so far`));
      if (state > 0.4) {
        before.emit(openAiFinal(id, `${id}.`));
        finished.add(id);
      }
    }
    await settle();

    await switchTo("hi");
    const after = sockets[1];
    const newIds = Array.from({ length: Math.floor(random() * 4) }, (_, index) => `new_${index}`);
    const oldAcks = oldIds.slice(ackedBeforeSwitch);
    const newCommits = [...newIds];
    const socketOf = (id: string) => (id.startsWith("old") ? before : after);
    for (;;) {
      const owed = [...acked].filter((id) => !finished.has(id));
      const moves = [
        ...(oldAcks.length ? ["oldAck"] : []),
        ...(newCommits.length ? ["newCommit"] : []),
        ...(owed.length ? ["final"] : []),
      ];
      if (!moves.length) break;
      const move = moves[Math.floor(random() * moves.length)];
      if (move === "oldAck") {
        const id = oldAcks.shift()!;
        before.emit(openAiCommitted(id));
        acked.add(id);
      } else if (move === "newCommit") {
        const id = newCommits.shift()!;
        await speak();
        await endTurn();
        after.emit(openAiCommitted(id));
        acked.add(id);
      } else {
        const id = owed[Math.floor(random() * owed.length)];
        if (random() < 0.5) socketOf(id).emit(openAiDelta(id, `${id} so far`));
        socketOf(id).emit(openAiFinal(id, `${id}.`));
        finished.add(id);
      }
      await settle();
    }

    const commitOrder = [...oldIds, ...newIds];
    expect(savedTexts()).toEqual(commitOrder.map((id) => `${id}.`));
    const places = broadcastPlacesByWords();
    for (const id of commitOrder) expect([...(places.get(id) ?? [])], `${id} keeps one place`).toHaveLength(1);
    const placeOf = (id: string) => [...places.get(id)!][0];
    expect([...commitOrder].sort((left, right) => placeOf(left) - placeOf(right))).toEqual(commitOrder);
  });
});

describe("one place per line, fixed at commit", () => {
  it("keeps an earlier line with partial text ahead of a later line that finished before the switch", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts, broadcastPlacesByWords } = await fixture(OPENAI);
    await start("en");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("earlier"));
    before.emit(openAiDelta("earlier", "Earlier"));
    await speak();
    await endTurn();
    before.emit(openAiCommitted("later"));
    before.emit(openAiFinal("later", "Later."));
    await settle();

    await switchTo("hi");
    before.emit(openAiFinal("earlier", "Earlier."));
    await settle();

    expect(savedTexts()).toEqual(["Earlier.", "Later."]);
    expect([...broadcastPlacesByWords().get("Earlier")!]).toHaveLength(1);
  });

  it.each(Array.from({ length: 100 }, (_, index) => index + 1))("Sarvam keeps commit order, seed %i", async (seed) => {
    vi.useFakeTimers();
    const random = seeded(seed);
    const { sockets, start, switchTo, speak, savedTexts } = await fixture(SARVAM);
    await start("hi");
    const before = sockets[0];
    const oldIds = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, index) => `old_${index}`);
    const finishedBeforeSwitch = Math.floor(random() * (oldIds.length + 1));
    await speak();
    for (const id of oldIds.slice(0, finishedBeforeSwitch)) before.emit(sarvamFinal(id, `${id}.`));
    await settle();

    await switchTo("ta");
    const after = sockets[1];
    const oldLeft = oldIds.slice(finishedBeforeSwitch);
    const newLeft = Array.from({ length: Math.floor(random() * 3) }, (_, index) => `new_${index}`);
    const newIds = [...newLeft];
    while (oldLeft.length || newLeft.length) {
      const fromOld = oldLeft.length && (!newLeft.length || random() < 0.5);
      if (fromOld) {
        const id = oldLeft.shift()!;
        before.emit(sarvamFinal(id, `${id}.`));
      } else {
        const id = newLeft.shift()!;
        await speak();
        after.emit(sarvamFinal(id, `${id}.`));
      }
      await settle();
    }
    await vi.advanceTimersByTimeAsync(10_000);

    const said = (ids: string[]) => ids.map((id) => `${id}.`).join(" ");
    expect(savedTexts()).toEqual([said(oldIds), ...(newIds.length > 0 ? [said(newIds)] : [])]);
  });
});

describe("a switch never drops audio the old provider acknowledged", () => {
  it("gap-marks only the item that failed and keeps draining the rest", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("fr");
    const before = sockets[0];
    await speak();
    await endTurn();
    before.emit(openAiCommitted("failed"));
    await speak();
    await endTurn();
    before.emit(openAiCommitted("healthy"));
    await settle();

    await switchTo("de");
    before.emit({
      type: "conversation.item.input_audio_transcription.failed",
      item_id: "failed",
      error: { message: "This item could not be transcribed" },
    });
    await settle();
    expect(before.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(15_000);
    before.emit(openAiFinal("healthy", "Healthy line."));
    await settle();

    expect(savedTexts()).toEqual([TRANSCRIPTION_GAP_MARKER, "Healthy line."]);
    expect(before.closed).toBe(true);
  });

  it("keeps an acknowledged line whose final arrives 15 s after the switch, in speaking order", async () => {
    vi.useFakeTimers();
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("fr");
    const french = sockets[0];
    await speak();
    await endTurn();
    french.emit(openAiCommitted("fr_1"));
    await settle();

    await switchTo("de");
    const german = sockets[1];
    await speak();
    await endTurn();
    german.emit(openAiCommitted("de_1"));
    german.emit(openAiFinal("de_1", "German line."));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(french.closed).toBe(false);
    french.emit(openAiFinal("fr_1", "French line."));
    await settle();

    expect(savedTexts()).toEqual(["French line.", "German line."]);
    expect(french.closed).toBe(true);
  });

  it("records a gap, and logs it, when an acknowledged line never arrives before the bound", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sockets, start, switchTo, speak, endTurn, savedTexts } = await fixture(OPENAI);
    await start("fr");
    const french = sockets[0];
    await speak();
    await endTurn();
    french.emit(openAiCommitted("fr_1"));
    await settle();

    await switchTo("de");
    await vi.advanceTimersByTimeAsync(TRANSCRIPTION_LINE_DEADLINE_MS + 100);

    expect(savedTexts()).toEqual([TRANSCRIPTION_GAP_MARKER]);
    expect(french.closed).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("not captioned"), expect.anything());
  });
});
