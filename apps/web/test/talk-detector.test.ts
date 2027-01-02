import { describe, expect, it } from "vitest";
import { createTalkDetector, TALK_SAMPLE_RATE } from "../src/app/lib/talk-detector";

const CHECK = TALK_SAMPLE_RATE / 10;

type Sound = (seconds: number) => { level: number; pitch: number };

const talking: Sound = (seconds) => ({
  level: seconds % 0.5 < 0.35 ? 0.2 : 0,
  pitch: 130 + 35 * Math.sin(2 * Math.PI * 1.3 * seconds),
});
const melody: Sound = (seconds) => ({
  level: seconds % 0.5 < 0.35 ? 0.2 : 0,
  pitch: [196, 220, 247, 262][Math.floor(seconds * 2) % 4],
});
const drone: Sound = (seconds) => ({ ...talking(seconds), level: 0.2 });
const thumps: Sound = (seconds) => ({
  level: seconds % 0.5 < 0.35 ? 0.2 : 0,
  pitch: 90 * (1 + 0.15 * Math.sin(2 * Math.PI * 5 * seconds)),
});
const room: Sound = (seconds) => ({ ...talking(seconds), level: 0.001 });

const play = (sound: Sound) => {
  let phase = 0;
  return (check: number) =>
    Float32Array.from({ length: CHECK }, (_, index) => {
      const { level, pitch } = sound(check / 10 + index / TALK_SAMPLE_RATE);
      phase += pitch / TALK_SAMPLE_RATE;
      return level * (((phase % 1) * 2 - 1) * 0.7 + Math.sin(2 * Math.PI * phase) * 0.3);
    });
};

const secondsUntilTold = (sound: Sound, loudspeakerLevel = 0) => {
  const isTalking = createTalkDetector(() => 1);
  const next = play(sound);
  for (let check = 0; check < 100; check += 1) {
    if (isTalking(next(check), loudspeakerLevel)) return check / 10;
  }
  return null;
};

describe("ADR 0109: what counts as talking on a muted microphone", () => {
  it("is a voice that glides and pauses, after about two seconds", () => {
    const seconds = secondsUntilTold(talking);
    expect(seconds).toBeGreaterThan(1.5);
    expect(seconds).toBeLessThan(3);
  });

  it.each([
    ["a melody of held notes", melody, 0],
    ["a voice that never pauses, like a hum or a fan", drone, 0],
    ["a desk that thumps under the keys, whose pitch jumps about", thumps, 0],
    ["talk far away in a quiet room", room, 0],
    ["the other people's voices out of the loudspeaker", talking, 0.3],
  ])("is not %s", (_, sound, loudspeakerLevel) => {
    expect(secondsUntilTold(sound, loudspeakerLevel)).toBeNull();
  });
});
