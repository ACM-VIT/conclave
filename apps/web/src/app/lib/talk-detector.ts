import { SPEECH_FRAME, type SpeechProbability } from "./speech-probability";

export const TALK_SAMPLE_RATE = 48_000;
const FRAMES_JUDGED = 200;
const CHECKS_IN_A_ROW = 5;

const AUDIBLE_LEVEL = 0.01;
const LOUDSPEAKER_SHARE = 0.5;
const LOUDSPEAKER_CHECKS = 6;

const SPEECH_PROBABILITY = 0.8;
const MIN_SPEECH_SHARE = 0.35;

const PAUSE_LEVEL = 0.15;
const MIN_PAUSE_SHARE = 0.12;

const PITCH_STEP = 6;
const PITCH_WINDOW = 320;
const SHORTEST_PERIOD = 20;
const LONGEST_PERIOD = 107;
const PITCH_REACH = (PITCH_WINDOW + LONGEST_PERIOD) * PITCH_STEP;
const MIN_VOICING = 0.6;
const SAME_VOICE_STEP = 0.15;
const MIN_GLIDE = 0.0045;
const MAX_GLIDE = 0.015;
const MIN_GLIDES = 10;

type Frame = { level: number; speech: boolean; period: number };

const QUIET: Omit<Frame, "level"> = { speech: false, period: 0 };

const levelOf = (samples: Float32Array, start: number): number => {
  let sum = 0;
  for (let i = 0; i < SPEECH_FRAME; i += 1) sum += samples[start + i] ** 2;
  return Math.sqrt(sum / SPEECH_FRAME);
};

const forPitch = (samples: Float32Array): Float32Array => {
  const coarse = new Float32Array(Math.floor(samples.length / PITCH_STEP));
  let previous = 0;
  let value = 0;
  for (let i = 0; i < coarse.length; i += 1) {
    let sum = 0;
    for (let k = 0; k < PITCH_STEP; k += 1) sum += samples[i * PITCH_STEP + k];
    const mean = sum / PITCH_STEP;
    value = 0.94 * (value + mean - previous);
    previous = mean;
    coarse[i] = value;
  }
  return coarse;
};

const likeness = new Float32Array(LONGEST_PERIOD + 2);

const voicePeriod = (coarse: Float32Array, start: number): number => {
  let energy = 0;
  let shifted = 0;
  for (let i = 0; i < PITCH_WINDOW; i += 1) {
    energy += coarse[start + i] ** 2;
    shifted += coarse[start + i + SHORTEST_PERIOD] ** 2;
  }
  let best = SHORTEST_PERIOD;
  for (let period = SHORTEST_PERIOD; period <= LONGEST_PERIOD; period += 1) {
    let sum = 0;
    for (let i = 0; i < PITCH_WINDOW; i += 1) sum += coarse[start + i] * coarse[start + i + period];
    likeness[period] = sum / Math.sqrt(energy * shifted + 1e-9);
    if (likeness[period] > likeness[best]) best = period;
    shifted += coarse[start + period + PITCH_WINDOW] ** 2 - coarse[start + period] ** 2;
  }
  for (let period = SHORTEST_PERIOD + 1; period < best - 3; period += 1) {
    const here = likeness[period];
    if (here > 0.9 * likeness[best] && here >= likeness[period - 1] && here >= likeness[period + 1]) {
      best = period;
      break;
    }
  }
  if (likeness[best] <= MIN_VOICING) return 0;
  if (best === SHORTEST_PERIOD || best === LONGEST_PERIOD) return best;
  const before = likeness[best - 1];
  const after = likeness[best + 1];
  const bend = before - 2 * likeness[best] + after;
  return bend < 0 ? best + (0.5 * (before - after)) / bend : best;
};

const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

const soundsLikeTalking = (frames: readonly Frame[]): boolean => {
  if (frames.length < FRAMES_JUDGED) return false;
  const shareOf = (matches: (frame: Frame) => boolean) => frames.filter(matches).length / frames.length;
  if (shareOf((frame) => frame.speech) <= MIN_SPEECH_SHARE) return false;

  const levels = frames.map((frame) => frame.level).sort((a, b) => a - b);
  const pause = PAUSE_LEVEL * levels[Math.floor(levels.length * 0.95)];
  if (shareOf((frame) => frame.level < pause) <= MIN_PAUSE_SHARE) return false;

  const glides = frames.flatMap(({ period }, index) => {
    const previous = frames[index - 1]?.period ?? 0;
    if (!period || !previous) return [];
    const glide = Math.abs(Math.log(period / previous));
    return glide < SAME_VOICE_STEP ? [glide] : [];
  });
  if (glides.length <= MIN_GLIDES) return false;
  const glide = middleOf(glides);
  return glide > MIN_GLIDE && glide < MAX_GLIDE;
};

export type TalkDetector = (samples: Float32Array, loudspeakerLevel: number) => boolean;

export const createTalkDetector = (speechProbability: SpeechProbability): TalkDetector => {
  let frames: Frame[] = [];
  let unread = new Float32Array(0);
  let loudspeaker: number[] = [];
  let checks = 0;

  return (samples, loudspeakerLevel) => {
    loudspeaker = [...loudspeaker, loudspeakerLevel].slice(-LOUDSPEAKER_CHECKS);
    const ownVoice = Math.max(AUDIBLE_LEVEL, LOUDSPEAKER_SHARE * Math.max(...loudspeaker));
    const heard = new Float32Array(unread.length + samples.length);
    heard.set(unread);
    heard.set(samples, unread.length);

    const starts: number[] = [];
    let end = 0;
    for (; end + PITCH_REACH <= heard.length; end += SPEECH_FRAME) starts.push(end);
    unread = heard.slice(end);

    const levels = starts.map((start) => levelOf(heard, start));
    if (levels.some((level) => level > ownVoice)) {
      const coarse = forPitch(heard);
      starts.forEach((start, index) => {
        const level = levels[index];
        const speech = speechProbability(heard, start) > SPEECH_PROBABILITY && level > ownVoice;
        frames.push({ level, speech, period: speech ? voicePeriod(coarse, start / PITCH_STEP) : 0 });
      });
    } else {
      levels.forEach((level) => frames.push({ level, ...QUIET }));
    }
    frames = frames.slice(-FRAMES_JUDGED);
    checks = soundsLikeTalking(frames) ? checks + 1 : 0;
    return checks >= CHECKS_IN_A_ROW;
  };
};
