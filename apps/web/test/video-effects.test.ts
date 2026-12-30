import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKGROUND_SCENES } from "../src/app/lib/background-scenes";
import {
  BACKGROUND_EFFECTS,
  DEFAULT_VIDEO_EFFECTS,
  normalizeVideoEffectsState,
  withCustomBackgroundPicture,
} from "../src/app/lib/video-effects";

describe("video effect backgrounds", () => {
  it.each(["snowy-cafe", "custom"])("blurs the room when a saved %s background is gone", (background) => {
    expect(normalizeVideoEffectsState({ ...DEFAULT_VIDEO_EFFECTS, filter: "crown", background })).toMatchObject({
      background: "blur-strong",
      filter: "crown",
    });
  });

  it("blurs the room when the browser no longer has a saved upload, and never touches a newer choice", () => {
    const saved = { ...DEFAULT_VIDEO_EFFECTS, background: "custom", customBackgroundId: "custom-background-1" } as const;
    const picture = { dataUrl: "data:image/png;base64,AA==", name: "Desk" };
    expect(withCustomBackgroundPicture(saved, saved.customBackgroundId, null)).toEqual({
      ...DEFAULT_VIDEO_EFFECTS,
      background: "blur-strong",
    });
    expect(withCustomBackgroundPicture(saved, saved.customBackgroundId, picture)).toMatchObject({
      background: "custom",
      customBackgroundDataUrl: picture.dataUrl,
      customBackgroundName: "Desk",
    });
    const newer = { ...saved, background: "deep-sea" } as const;
    expect(withCustomBackgroundPicture(newer, saved.customBackgroundId, null)).toBe(newer);
  });

  it("ships a picture and a small picture for every scene and nothing else", () => {
    const files = BACKGROUND_SCENES.map(({ id }) => `${id}.webp`).sort();
    for (const folder of ["backgrounds", "background-thumbnails"]) {
      expect(readdirSync(new URL(`../public/effects/${folder}/`, import.meta.url)).sort()).toEqual(files);
    }
  });

  it("accepts every exposed background option", () => {
    for (const option of BACKGROUND_EFFECTS) {
      const normalized = normalizeVideoEffectsState({
        ...DEFAULT_VIDEO_EFFECTS,
        background: option.id,
        customBackgroundDataUrl:
          option.id === "custom" ? "data:image/png;base64,AA==" : null,
      });

      expect(normalized.background).toBe(option.id);
    }
  });
});
