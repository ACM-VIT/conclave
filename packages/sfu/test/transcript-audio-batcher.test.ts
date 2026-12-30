import { describe, expect, it } from "vitest";
import type { TranscriptSpeaker } from "../types.js";
import {
  TranscriptAudioBatcher,
  type TranscriptAudioBatchSink,
} from "../server/transcript/audioBatcher.js";

type AudioEvent =
  | { type: "chunk"; speaker: TranscriptSpeaker; bytes: number }
  | { type: "turn end"; speaker: TranscriptSpeaker };

const speaker = (userId: string, displayName: string): TranscriptSpeaker => ({
  userId,
  displayName,
  source: "remote",
});

const pcm = (sampleCount: number, amplitude: number): Buffer => {
  const buffer = Buffer.alloc(sampleCount * 2);
  for (let index = 0; index < sampleCount; index += 1) {
    buffer.writeInt16LE(amplitude, index * 2);
  }
  return buffer;
};

const createSink = (events: AudioEvent[]): TranscriptAudioBatchSink => ({
  sendAudioChunk(audio, speaker) {
    events.push({
      type: "chunk",
      speaker,
      bytes: Buffer.from(audio, "base64").length,
    });
    return true;
  },
  clearAudio(speaker) {
    events.push({ type: "turn end", speaker });
    return true;
  },
});

const FRAME_MS = 20;
const SPEECH = pcm(4, 2200);
const SILENCE = pcm(4, 0);

const talk = (batchTargetSamples = 4) => {
  const events: AudioEvent[] = [];
  const clock = { now: 1_000 };
  const batcher = (who: TranscriptSpeaker) =>
    new TranscriptAudioBatcher({
      speaker: who,
      sink: createSink(events),
      now: () => clock.now,
      batchTargetSamples,
    });
  const play = (ms: number, frames: [TranscriptAudioBatcher, Buffer][]) => {
    for (let elapsed = 0; elapsed < ms; elapsed += FRAME_MS) {
      clock.now += FRAME_MS;
      for (const [each, audio] of frames) each.pushPcm(audio);
    }
  };
  const turnEnds = () => events.filter(({ type }) => type === "turn end").map(({ speaker: who }) => who.userId);
  return { events, clock, batcher, play, turnEnds };
};

describe("TranscriptAudioBatcher", () => {
  const ada = speaker("u1", "Ada");
  const grace = speaker("u2", "Grace");

  it("never ends a turn while its speaker keeps talking, however long and whoever else talks", () => {
    const { batcher, play, turnEnds } = talk();
    const adaBatcher = batcher(ada);
    const graceBatcher = batcher(grace);
    play(4_000, [[adaBatcher, SPEECH]]);
    play(2_000, [[adaBatcher, SPEECH], [graceBatcher, SPEECH]]);
    play(2_000, [[adaBatcher, SPEECH], [graceBatcher, SILENCE]]);

    expect(turnEnds()).toEqual(["u2"]);
  });

  it("keeps a sentence whole through a short pause for breath", () => {
    const { batcher, play, turnEnds } = talk();
    const adaBatcher = batcher(ada);
    play(1_000, [[adaBatcher, SPEECH]]);
    play(700, [[adaBatcher, SILENCE]]);
    play(1_000, [[adaBatcher, SPEECH]]);

    expect(turnEnds()).toEqual([]);
  });

  it("ends the turn within a second of the last word, on silence or on no packets at all", () => {
    const { batcher, clock, play, turnEnds } = talk();
    const adaBatcher = batcher(ada);
    play(1_000, [[adaBatcher, SPEECH]]);
    play(900, [[adaBatcher, SILENCE]]);
    expect(turnEnds()).toEqual(["u1"]);

    play(1_000, [[adaBatcher, SPEECH]]);
    clock.now += 900;
    expect(adaBatcher.endPausedTurn()).toBe(true);
    expect(adaBatcher.endPausedTurn()).toBe(false);
    expect(turnEnds()).toEqual(["u1", "u1"]);
  });

  it("sends the last short words before the turn ends, without waiting for a full batch", () => {
    const { batcher, events, play } = talk(1_000);
    const adaBatcher = batcher(ada);
    play(60, [[adaBatcher, SPEECH]]);
    expect(events).toEqual([]);
    play(500, [[adaBatcher, SILENCE]]);
    expect(events.map(({ type }) => type)).toEqual(["chunk"]);
    play(400, [[adaBatcher, SILENCE]]);
    expect(events.map(({ type }) => type)).toEqual(["chunk", "turn end"]);
  });

  it("sends what is pending and ends the turn at once when the microphone goes away", () => {
    const { batcher, events } = talk(10);
    const adaBatcher = batcher(ada);
    expect(adaBatcher.pushPcm(pcm(3, 2400))).toBe(true);
    adaBatcher.endTurn();

    expect(events).toEqual([
      { type: "chunk", speaker: ada, bytes: 6 },
      { type: "turn end", speaker: ada },
    ]);
    expect(adaBatcher.endTurn()).toBe(false);
  });

  it("sends the first moments of a pause but not long silence", () => {
    const { batcher, clock } = talk();
    const adaBatcher = batcher(ada);
    expect(adaBatcher.pushPcm(SPEECH)).toBe(true);
    clock.now += 100;
    expect(adaBatcher.pushPcm(SILENCE)).toBe(true);
    clock.now += 1_000;
    expect(adaBatcher.pushPcm(SILENCE)).toBe(false);
  });

  it("keeps quiet but non-silent mic input", () => {
    const { batcher, events } = talk();
    expect(batcher(ada).pushPcm(pcm(4, 32))).toBe(true);
    expect(events).toEqual([{ type: "chunk", speaker: ada, bytes: 8 }]);
  });

  it("sends nothing for a track that is only quiet", () => {
    const { batcher, events, play } = talk();
    const adaBatcher = batcher(ada);
    play(3_000, [[adaBatcher, SILENCE]]);
    expect(adaBatcher.endTurn()).toBe(false);
    expect(events).toEqual([]);
  });
});
