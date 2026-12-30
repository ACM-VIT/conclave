export const SAMPLE_RATE = 24_000;
export const FRAME_MS = 20;
export const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1_000;

const TAG_BITS = 32;
const TAG_MAGIC = 0b1011_0101;
const SPEECH_AMPLITUDE = 2_600;

export type Word = { text: string; fromFrame: number; toFrame: number };
export type Sentence = { atMs: number; words: number; wordMs?: number; gapMs?: number };
export type Voice = { id: number; userId: string; displayName: string; words: Word[]; sentences: Word[][]; frames: number };
export type TaggedFrame = { voice: number; frame: number };

export const voiceOf = (id: number, name: string, sentences: Sentence[]): Voice => {
  const spoken = sentences.map(({ atMs, words, wordMs = 280, gapMs = 60 }, sentence) =>
    Array.from({ length: words }, (_, index): Word => {
      const from = atMs + index * (wordMs + gapMs);
      return {
        text: `${name.toLowerCase()}${sentence + 1}.${index + 1}`,
        fromFrame: Math.round(from / FRAME_MS),
        toFrame: Math.round((from + wordMs) / FRAME_MS),
      };
    }),
  );
  const words = spoken.flat();
  return {
    id,
    userId: `${name.toLowerCase()}@measure.test`,
    displayName: name,
    words,
    sentences: spoken,
    frames: Math.max(...words.map(({ toFrame }) => toFrame)),
  };
};

export const speaksAt = (voice: Voice, frame: number): boolean =>
  voice.words.some(({ fromFrame, toFrame }) => frame >= fromFrame && frame < toFrame);

const tagOf = (voice: number, frame: number): number[] =>
  [
    ...Array.from({ length: 4 }, (_, bit) => (voice >> bit) & 1),
    ...Array.from({ length: 20 }, (_, bit) => (frame >> bit) & 1),
    ...Array.from({ length: 8 }, (_, bit) => (TAG_MAGIC >> bit) & 1),
  ];

export const frameAudio = (voice: Voice, frame: number): Buffer => {
  const audio = Buffer.alloc(FRAME_SAMPLES * 2);
  const speaking = speaksAt(voice, frame);
  const pitch = 110 + voice.id * 23;
  const tag = tagOf(voice.id, frame);
  for (let index = 0; index < FRAME_SAMPLES; index += 1) {
    const time = (frame * FRAME_SAMPLES + index) / SAMPLE_RATE;
    const tone = speaking
      ? Math.round(
          SPEECH_AMPLITUDE *
            (Math.sin(2 * Math.PI * pitch * time) + 0.5 * Math.sin(4 * Math.PI * pitch * time)),
        )
      : 0;
    const bit = index % 3 === 0 && index / 3 < TAG_BITS ? tag[index / 3] : 0;
    audio.writeInt16LE((tone & ~1) | bit, index * 2);
  }
  return audio;
};

export const readFrames = (audio: Buffer, sampleRate: number): { frames: TaggedFrame[]; untaggedSamples: number } => {
  const step = (3 * sampleRate) / SAMPLE_RATE;
  const samplesPerFrame = (FRAME_SAMPLES * sampleRate) / SAMPLE_RATE;
  const frames: TaggedFrame[] = [];
  let untaggedSamples = 0;
  for (let start = 0; start < audio.length / 2; start += samplesPerFrame) {
    let tag = 0n;
    for (let bit = 0; bit < TAG_BITS; bit += 1) {
      const at = (start + bit * step) * 2;
      if (at + 1 < audio.length && (audio.readInt16LE(at) & 1) === 1) tag |= 1n << BigInt(bit);
    }
    if (Number(tag >> 24n) !== TAG_MAGIC) {
      untaggedSamples += Math.min(samplesPerFrame, audio.length / 2 - start);
      continue;
    }
    frames.push({ voice: Number(tag & 0xfn), frame: Number((tag >> 4n) & 0xfffffn) });
  }
  return { frames, untaggedSamples };
};
