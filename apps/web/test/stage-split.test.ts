import { describe, expect, it } from "vitest";
import {
  PARTICIPANT_RAIL,
  SHARE_HEADER_HEIGHT,
  STAGE_GAP,
  SIDE_BY_SIDE_PREFERRED_MAIN,
  STAGE_MAIN_MIN,
  chooseStageSplit,
  stageMainSize,
  stageSplitCandidates,
} from "../src/app/lib/stage-split";

const fittedWidth = (size: { width: number; height: number }) =>
  Math.min(size.width, (size.height * 16) / 9);
const fitted = (size: { width: number; height: number }) => {
  const width = fittedWidth(size);
  return width * ((width * 9) / 16);
};

describe("chooseStageSplit", () => {
  it.each([
    ["640 x 800, chat open", 216, 664, "stack"],
    ["768 x 800, chat open", 344, 664, "stack"],
    ["768 x 300, chat open", 344, 164, "side"],
    ["768 x 275, chat open", 344, 139, "side"],
    ["640 x 275, chat open", 216, 139, "main-only"],
    ["640 x 800, chat closed", 576, 664, "side"],
    ["768 x 800, chat closed", 704, 664, "side"],
    ["1280 x 800, chat open", 856, 664, "side"],
    ["1280 x 800, chat closed", 1216, 664, "side"],
    ["1280 x 900, chat open", 856, 764, "side"],
    ["1024 x 600, chat closed", 960, 464, "side"],
  ] as const)("participant rail at %s", (_label, width, height, mode) => {
    expect(chooseStageSplit({ width, height }, PARTICIPANT_RAIL).mode).toBe(mode);
  });

  it("keeps the main surface at its minimum size whenever a rail is shown", () => {
    for (const aspect of [null, 9 / 16, 16 / 10, 16 / 9, 21 / 9]) {
      const rail = PARTICIPANT_RAIL;
      for (let width = 120; width <= 1600; width += 13) {
        for (let height = 60; height <= 1000; height += 11) {
          const split = chooseStageSplit(
            { width, height },
            rail,
            aspect && { aspect, headerHeight: SHARE_HEADER_HEIGHT },
          );
          const main = stageMainSize({ width, height }, split);
          if (split.mode === "main-only") {
            expect(main).toEqual({ width, height });
            continue;
          }
          expect(main.width).toBeGreaterThanOrEqual(STAGE_MAIN_MIN.width);
          expect(main.height).toBeGreaterThanOrEqual(STAGE_MAIN_MIN.height);
          const railSpan = split.mode === "side" ? width : height;
          expect(split.railSize + STAGE_GAP).toBeLessThanOrEqual(railSpan);
          if (split.mode === "side") {
            expect(split.railSize).toBeGreaterThanOrEqual(rail.sideMin);
            expect(split.railSize).toBeLessThanOrEqual(rail.sideMax);
          } else {
            expect(split.railSize).toBeGreaterThanOrEqual(rail.stackMin);
            expect(split.railSize).toBeLessThanOrEqual(rail.stackMax);
          }
        }
      }
    }
  });

  it("keeps the rail beside a main surface that fits 400 x 225, else takes the larger 16:9 area", () => {
    for (let width = 200; width <= 1600; width += 37) {
      for (let height = 100; height <= 1000; height += 31) {
        const size = { width, height };
        const split = chooseStageSplit(size, PARTICIPANT_RAIL);
        const candidates = stageSplitCandidates(size, PARTICIPANT_RAIL);
        if (candidates.length === 0) {
          expect(split.mode).toBe("main-only");
          continue;
        }
        const side = candidates.find((candidate) => candidate.mode === "side");
        const sideMain = side ? stageMainSize(size, side) : null;
        if (sideMain && fittedWidth(sideMain) >= SIDE_BY_SIDE_PREFERRED_MAIN.width) {
          expect(split).toEqual(side);
          continue;
        }
        const best = Math.max(
          ...candidates.map((candidate) => fitted(stageMainSize(size, candidate))),
        );
        expect(fitted(stageMainSize(size, split))).toBe(best);
      }
    }
  });

  it("keeps people beside a phone's tall screen where stacking them would shrink it", () => {
    const tallScreen = { aspect: 9 / 16, headerHeight: SHARE_HEADER_HEIGHT };
    expect(chooseStageSplit({ width: 600, height: 500 }, PARTICIPANT_RAIL, tallScreen).mode).toBe("side");
    expect(chooseStageSplit({ width: 326, height: 676 }, PARTICIPANT_RAIL, tallScreen).mode).toBe("stack");
  });

  it("keeps a side rail before the stage is measured", () => {
    expect(chooseStageSplit(null, PARTICIPANT_RAIL)).toEqual({
      mode: "side",
      railSize: PARTICIPANT_RAIL.sideMin,
    });
  });
});
