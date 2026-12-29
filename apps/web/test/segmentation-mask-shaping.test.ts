import { describe, expect, it } from "vitest";
import {
  createSegmentationMaskBuffers,
  shapeSegmentationMask,
  type SegmentationMaskProfile,
} from "../src/app/lib/segmentation-mask-shaping";

type MaskInput = { confidence: Float32Array } | { category: Uint8Array };

const PROFILES: Record<string, SegmentationMaskProfile> = {
  blur: { riseAlpha: 0.86, fallAlpha: 0.74, edgeGrowAlpha: 0.14, edgeErodeAlpha: 0.38 },
  replacement: { riseAlpha: 0.92, fallAlpha: 0.52, edgeGrowAlpha: 0.24, edgeErodeAlpha: 0.3 },
  noGrow: { riseAlpha: 0.86, fallAlpha: 0.74, edgeGrowAlpha: 0, edgeErodeAlpha: 0.38 },
};

const SIZES: [number, number][] = [
  [1, 1],
  [1, 7],
  [7, 1],
  [2, 2],
  [3, 5],
  [64, 36],
  [160, 90],
];

const expectedConfidence = (confidence: number) => {
  const normalized = Math.min(Math.max((confidence - 0.32) / (0.8 - 0.32), 0), 1);
  const shaped = Math.pow(normalized * normalized * (3 - 2 * normalized), 0.9);
  return shaped <= 0.05 ? 0 : shaped;
};

const createExpectedMask = (width: number, height: number) => {
  const history = new Uint8Array(width * height);

  const edgePass = (
    source: Uint8Array,
    strength: number,
    pick: (...values: number[]) => number,
    applies: (neighbour: number, alpha: number) => boolean,
  ) => {
    const target = new Uint8Array(source.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const neighbours: number[] = [];
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const row = Math.min(height - 1, Math.max(0, y + dy));
            const column = Math.min(width - 1, Math.max(0, x + dx));
            neighbours.push(source[row * width + column]);
          }
        }
        const alpha = source[y * width + x];
        const neighbour = pick(...neighbours);
        const edge = applies(neighbour, alpha)
          ? Math.round(alpha + (neighbour - alpha) * strength)
          : alpha;
        target[y * width + x] = edge <= Math.round(0.05 * 255) ? 0 : edge;
      }
    }
    return target;
  };

  return (input: MaskInput, profile: SegmentationMaskProfile, smooth: boolean) => {
    let alphas: Uint8Array = new Uint8Array(width * height);
    for (let index = 0; index < alphas.length; index += 1) {
      const target =
        "confidence" in input
          ? Math.round(expectedConfidence(input.confidence[index] ?? 0) * 255)
          : input.category[index] === 1
            ? 255
            : 0;
      const previous = history[index];
      const strength = target >= previous ? profile.riseAlpha : profile.fallAlpha;
      history[index] = smooth ? Math.round(previous + (target - previous) * strength) : target;
      alphas[index] = history[index];
    }
    if (profile.edgeGrowAlpha > 0) {
      alphas = edgePass(alphas, profile.edgeGrowAlpha, Math.max, (near, own) => near > own);
    }
    alphas = edgePass(alphas, profile.edgeErodeAlpha, Math.min, (near, own) => near < own);
    const pixels = new Uint8ClampedArray(alphas.length * 4).fill(255);
    alphas.forEach((alpha, index) => {
      pixels[index * 4 + 3] = alpha;
    });
    return pixels;
  };
};

const createRandom = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const person = (width: number, height: number, shift: number) =>
  Float32Array.from({ length: width * height }, (_, index) => {
    const x = (index % width) - width / 2 - shift;
    const y = Math.floor(index / width) - height * 0.6;
    const distance = Math.hypot(x / (width * 0.22), y / (height * 0.5));
    return Math.min(1, Math.max(0, 1.6 - distance * 1.1));
  });

const firstDifference = (actual: Uint8ClampedArray, expected: Uint8ClampedArray) => {
  const index = actual.findIndex((value, at) => value !== expected[at]);
  return index < 0 ? null : { index, actual: actual[index], expected: expected[index] };
};

const expectSameFrames = (
  width: number,
  height: number,
  profile: SegmentationMaskProfile,
  frames: MaskInput[],
) => {
  const buffers = createSegmentationMaskBuffers(width, height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const expected = createExpectedMask(width, height);
  frames.forEach((frame, index) => {
    const smooth = index > 0;
    const grew = shapeSegmentationMask(buffers, { ...frame, profile, smooth, pixels });
    expect(grew).toBe(profile.edgeGrowAlpha > 0);
    expect({ frame: index, difference: firstDifference(pixels, expected(frame, profile, smooth)) }).toEqual({
      frame: index,
      difference: null,
    });
  });
};

describe.each(Object.entries(PROFILES))("segmentation mask shaping, %s profile", (_, profile) => {
  it.each(SIZES)("matches the per-pixel maths on random masks at %ix%i", (width, height) => {
    const random = createRandom(width * 1000 + height);
    const count = width * height;
    const frames: MaskInput[] = Array.from({ length: 12 }, (_unused, index) =>
      index % 4 === 3
        ? { category: Uint8Array.from({ length: count }, () => Math.floor(random() * 3)) }
        : { confidence: Float32Array.from({ length: count }, () => random() * 1.2 - 0.1) },
    );
    expectSameFrames(width, height, profile, frames);
  });

  it("matches on a person moving across the frame", () => {
    const frames = Array.from({ length: 12 }, (_unused, index) => ({
      confidence: person(160, 90, index * 3 - 18),
    }));
    expectSameFrames(160, 90, profile, frames);
  });

  it("matches at every confidence step and on values a model should never give", () => {
    const steps = Float32Array.from({ length: 4096 }, (_unused, index) => index / 4095);
    const odd = Float32Array.from(
      { length: 4096 },
      (_unused, index) =>
        [Number.NaN, -1, 2, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0.32, 0.8][index % 7],
    );
    const short = steps.slice(0, 1000);
    expectSameFrames(64, 64, profile, [
      { confidence: steps },
      { confidence: odd },
      { confidence: steps },
      { confidence: short },
      { confidence: odd },
    ]);
  });
});
