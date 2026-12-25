export const MASK_CONFIDENCE_FLOOR = 0.32;
export const MASK_CONFIDENCE_CEILING = 0.8;
export const MASK_CONFIDENCE_GAMMA = 0.9;
export const MASK_ALPHA_CLIP = 0.05;
export const MASK_EDGE_ERODE_PASSES = 1;

const CONFIDENCE_RANGE = MASK_CONFIDENCE_CEILING - MASK_CONFIDENCE_FLOOR;
const CLIP_ALPHA = Math.round(MASK_ALPHA_CLIP * 255);

export type SegmentationMaskProfile = {
  riseAlpha: number;
  fallAlpha: number;
  edgeGrowAlpha: number;
  edgeErodeAlpha: number;
};

export type SegmentationMaskBuffers = {
  width: number;
  height: number;
  history: Uint8Array;
  front: Uint8Array;
  back: Uint8Array;
};

export type SegmentationMaskFrame = {
  confidence?: Float32Array | null;
  category?: Uint8Array | null;
  profile: SegmentationMaskProfile;
  smooth: boolean;
  pixels: Uint8ClampedArray;
};

export const createSegmentationMaskBuffers = (
  width: number,
  height: number,
): SegmentationMaskBuffers => {
  const paddedCount = (width + 2) * (height + 2);
  return {
    width,
    height,
    history: new Uint8Array(width * height),
    front: new Uint8Array(paddedCount),
    back: new Uint8Array(paddedCount),
  };
};

const repeatBorder = (buffer: Uint8Array, width: number, height: number) => {
  const stride = width + 2;
  for (let row = 1; row <= height; row += 1) {
    const start = row * stride;
    buffer[start] = buffer[start + 1];
    buffer[start + width + 1] = buffer[start + width];
  }
  buffer.copyWithin(0, stride, stride * 2);
  buffer.copyWithin((height + 1) * stride, height * stride, (height + 1) * stride);
};

const growEdges = (
  source: Uint8Array,
  target: Uint8Array,
  width: number,
  height: number,
  strength: number,
) => {
  repeatBorder(source, width, height);
  const stride = width + 2;
  for (let row = 1; row <= height; row += 1) {
    let index = row * stride + 1;
    let left = Math.max(source[index - 1 - stride], source[index - 1], source[index - 1 + stride]);
    let center = Math.max(source[index - stride], source[index], source[index + stride]);
    for (let column = 0; column < width; column += 1, index += 1) {
      const above = source[index + 1 - stride];
      const beside = source[index + 1];
      const below = source[index + 1 + stride];
      let right = above > beside ? above : beside;
      if (below > right) right = below;
      let strongest = left > center ? left : center;
      if (right > strongest) strongest = right;
      const alpha = source[index];
      const edgeAlpha =
        strongest > alpha ? Math.round(alpha + (strongest - alpha) * strength) : alpha;
      target[index] = edgeAlpha <= CLIP_ALPHA ? 0 : edgeAlpha;
      left = center;
      center = right;
    }
  }
};

const erodeEdges = (
  source: Uint8Array,
  target: Uint8Array,
  width: number,
  height: number,
  strength: number,
) => {
  repeatBorder(source, width, height);
  const stride = width + 2;
  for (let row = 1; row <= height; row += 1) {
    let index = row * stride + 1;
    let left = Math.min(source[index - 1 - stride], source[index - 1], source[index - 1 + stride]);
    let center = Math.min(source[index - stride], source[index], source[index + stride]);
    for (let column = 0; column < width; column += 1, index += 1) {
      const above = source[index + 1 - stride];
      const beside = source[index + 1];
      const below = source[index + 1 + stride];
      let right = above < beside ? above : beside;
      if (below < right) right = below;
      let weakest = left < center ? left : center;
      if (right < weakest) weakest = right;
      const alpha = source[index];
      const edgeAlpha =
        weakest < alpha ? Math.round(alpha + (weakest - alpha) * strength) : alpha;
      target[index] = edgeAlpha <= CLIP_ALPHA ? 0 : edgeAlpha;
      left = center;
      center = right;
    }
  }
};

const shapedAlpha = (normalized: number) => {
  const shaped = Math.pow(
    normalized * normalized * (3 - 2 * normalized),
    MASK_CONFIDENCE_GAMMA,
  );
  return shaped <= MASK_ALPHA_CLIP ? 0 : Math.round(shaped * 255);
};

export const shapeSegmentationMask = (
  buffers: SegmentationMaskBuffers,
  { confidence, category, profile, smooth, pixels }: SegmentationMaskFrame,
): boolean => {
  const { width, height, history } = buffers;
  let { front, back } = buffers;
  const { riseAlpha, fallAlpha, edgeGrowAlpha, edgeErodeAlpha } = profile;
  const stride = width + 2;

  for (let row = 0, index = 0; row < height; row += 1) {
    let padded = (row + 1) * stride + 1;
    for (let column = 0; column < width; column += 1, index += 1, padded += 1) {
      let alpha = 0;
      if (confidence) {
        const normalized =
          ((confidence[index] ?? 0) - MASK_CONFIDENCE_FLOOR) / CONFIDENCE_RANGE;
        if (normalized >= 1) alpha = 255;
        else if (!(normalized <= 0)) alpha = shapedAlpha(normalized);
      } else if (category?.[index] === 1) {
        alpha = 255;
      }
      const previous = history[index];
      if (smooth && previous !== alpha) {
        alpha = Math.round(
          previous + (alpha - previous) * (alpha >= previous ? riseAlpha : fallAlpha),
        );
      }
      history[index] = alpha;
      front[padded] = alpha;
    }
  }

  const growsEdges = edgeGrowAlpha > 0;
  if (growsEdges) {
    growEdges(front, back, width, height, edgeGrowAlpha);
    [front, back] = [back, front];
  }
  for (let pass = 0; pass < MASK_EDGE_ERODE_PASSES; pass += 1) {
    erodeEdges(front, back, width, height, edgeErodeAlpha);
    [front, back] = [back, front];
  }

  for (let row = 0, offset = 0; row < height; row += 1) {
    let padded = (row + 1) * stride + 1;
    for (let column = 0; column < width; column += 1, padded += 1, offset += 4) {
      pixels[offset] = 255;
      pixels[offset + 1] = 255;
      pixels[offset + 2] = 255;
      pixels[offset + 3] = front[padded];
    }
  }
  return growsEdges;
};
