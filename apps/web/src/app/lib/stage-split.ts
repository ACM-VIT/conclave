export type StageSplitMode = "side" | "stack" | "main-only";

export interface StageSplit {
  mode: StageSplitMode;
  railSize: number;
}

export interface StageSize {
  width: number;
  height: number;
}

export interface StageRailSpec {
  sideRatio: number;
  sideMin: number;
  sideMax: number;
  stackMin: number;
  stackMax: number;
}

export const STAGE_GAP = 12;

export const SHARE_HEADER_HEIGHT = 28;

export const STAGE_MAIN_MIN: StageSize = { width: 160, height: 90 };

export const SIDE_BY_SIDE_PREFERRED_MAIN: StageSize = { width: 400, height: 225 };

export const PARTICIPANT_RAIL: StageRailSpec = {
  sideRatio: 0.22,
  sideMin: 160,
  sideMax: 240,
  stackMin: 80,
  stackMax: 128,
};

export interface StagePicture {
  aspect: number;
  headerHeight: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

const WIDE_PICTURE: StagePicture = { aspect: 16 / 9, headerHeight: 0 };

const fittedArea = ({ width, height }: StageSize, { aspect, headerHeight }: StagePicture) => {
  const fittedWidth = Math.max(0, Math.min(width, (height - headerHeight) * aspect));
  return (fittedWidth * fittedWidth) / aspect;
};

export function stageMainSize(size: StageSize, split: StageSplit): StageSize {
  if (split.mode === "side") {
    return { width: size.width - STAGE_GAP - split.railSize, height: size.height };
  }
  if (split.mode === "stack") {
    return { width: size.width, height: size.height - STAGE_GAP - split.railSize };
  }
  return { width: size.width, height: size.height };
}

export function stageSplitCandidates(
  size: StageSize,
  rail: StageRailSpec,
  picture: StagePicture | null = null,
): StageSplit[] {
  const sideRoom =
    picture === null
      ? size.width * rail.sideRatio
      : size.width - STAGE_GAP - (size.height - picture.headerHeight) * picture.aspect;
  const side: StageSplit = {
    mode: "side",
    railSize: clamp(Math.round(sideRoom), rail.sideMin, rail.sideMax),
  };
  const stack: StageSplit = {
    mode: "stack",
    railSize: clamp(
      Math.floor(size.height - STAGE_GAP - STAGE_MAIN_MIN.height),
      rail.stackMin,
      rail.stackMax,
    ),
  };
  return [side, stack].filter((split) => {
    const main = stageMainSize(size, split);
    return main.width >= STAGE_MAIN_MIN.width && main.height >= STAGE_MAIN_MIN.height;
  });
}

export function chooseStageSplit(
  size: StageSize | null,
  rail: StageRailSpec,
  picture: StagePicture | null = null,
): StageSplit {
  if (!size || size.width <= 0 || size.height <= 0) {
    return { mode: "side", railSize: rail.sideMin };
  }
  const candidates = stageSplitCandidates(size, rail, picture);
  const pictureArea = (split: StageSplit) => fittedArea(stageMainSize(size, split), picture ?? WIDE_PICTURE);
  const side = candidates.find((split) => split.mode === "side");
  if (side && pictureArea(side) >= fittedArea(SIDE_BY_SIDE_PREFERRED_MAIN, WIDE_PICTURE)) return side;
  return candidates.reduce<StageSplit>(
    (best, split) =>
      best.mode === "main-only" || pictureArea(split) > pictureArea(best) ? split : best,
    { mode: "main-only", railSize: 0 },
  );
}
