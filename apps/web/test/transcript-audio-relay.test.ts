import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TranscriptAudioRelay } from "../src/app/lib/transcript-audio";

const RATE = 24_000;
const FRAME_MS = 100;
const ada = { userId: "ada", displayName: "Ada", source: "local" as const };
const grace = { userId: "grace", displayName: "Grace", source: "remote" as const };

type Processor = {
  onaudioprocess: ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null;
  connect(): void;
  disconnect(): void;
};

const processors: Processor[] = [];
const node = () => ({ connect: () => {}, disconnect: () => {}, gain: { value: 1 } });

class FakeAudioContext {
  readonly state = "running";
  readonly sampleRate = RATE;
  readonly destination = {};
  createGain = node;
  createMediaStreamSource = node;
  createScriptProcessor = () => {
    const processor: Processor = { onaudioprocess: null, connect: () => {}, disconnect: () => {} };
    processors.push(processor);
    return processor;
  };
  close = () => Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  processors.length = 0;
  vi.stubGlobal("window", {
    AudioContext: FakeAudioContext,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const microphone = () =>
  ({ getAudioTracks: () => [{ enabled: true, readyState: "live" }] }) as unknown as MediaStream;

const relayFor = async (...speakers: (typeof ada | typeof grace)[]) => {
  const events: string[] = [];
  const relay = new TranscriptAudioRelay({
    onAudioChunk: (_audio, { userId }) => events.push(`audio ${userId}`),
    onClear: ({ userId }) => events.push(`turn end ${userId}`),
  });
  await relay.start(speakers.map((speaker) => ({ id: speaker.userId, stream: microphone(), speaker })));
  const play = async (ms: number, ...levels: number[]) => {
    for (let elapsed = 0; elapsed < ms; elapsed += FRAME_MS) {
      levels.forEach((level, index) => {
        const samples = new Float32Array((RATE * FRAME_MS) / 1_000).fill(level);
        processors[index].onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });
      });
      await vi.advanceTimersByTimeAsync(FRAME_MS);
    }
  };
  const turnEnds = () => events.filter((event) => event.startsWith("turn end"));
  return { relay, events, play, turnEnds };
};

const LOUD = 0.2;
const SILENT = 0;

describe("the browser's own relay of meeting audio to live notes", () => {
  it("never ends a turn while the person keeps talking, whoever else starts and stops", async () => {
    const { play, turnEnds } = await relayFor(ada, grace);
    await play(3_000, LOUD, SILENT);
    await play(2_000, LOUD, LOUD);
    await play(2_000, LOUD, SILENT);

    expect(turnEnds()).toEqual(["turn end grace"]);
  });

  it("keeps a sentence whole through a short pause and ends it within a second of the last word", async () => {
    const { play, events, turnEnds } = await relayFor(ada);
    await play(1_000, LOUD);
    await play(600, SILENT);
    await play(1_000, LOUD);
    expect(turnEnds()).toEqual([]);

    await play(1_000, SILENT);
    expect(events.at(-1)).toBe("turn end ada");
    await play(3_000, SILENT);
    expect(turnEnds()).toEqual(["turn end ada"]);
  });

  it("sends the last words and ends the turn when notes stop", async () => {
    const { relay, play, events } = await relayFor(ada);
    await play(100, LOUD);
    expect(events).toEqual([]);
    await relay.stop();

    expect(events).toEqual(["audio ada", "turn end ada"]);
  });
});
