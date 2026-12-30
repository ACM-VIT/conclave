import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  mayUseSharedBrowser,
  pageSizeForStage,
  sharedBrowserInputs,
  sharedBrowserPageSize,
} from "../src/shared-browser";
import {
  mixScenes,
  packSharedBrowserFrame,
  readSharedBrowserFrame,
  splitSharedBrowserBody,
} from "../src/shared-browser-frame";

const bytes = (...values: number[]) => new Uint8Array(values);

describe("a picture on its way to a viewer", () => {
  it("comes back whole, resources first", () => {
    const resources = bytes(1, 2, 3);
    const scene = bytes(9, 8, 7, 6);
    const header = {
      isReset: true,
      isChange: false,
      width: 1920,
      height: 1080,
      sceneId: 4_000_000_000,
      baseSceneId: 0,
      resourcesLength: 3,
      sceneLength: 4,
    };
    const message = packSharedBrowserFrame(header, gzipSync(Buffer.concat([resources, scene])));

    const read = readSharedBrowserFrame(message)!;
    expect(read.header).toEqual(header);
    const body = splitSharedBrowserBody(read.header, gunzipSync(read.compressedBody))!;
    expect([...body.resources]).toEqual([1, 2, 3]);
    expect([...body.scene]).toEqual([9, 8, 7, 6]);
  });

  it("is a small message when little of the page changed", () => {
    const before = crypto.getRandomValues(new Uint8Array(60_000));
    const after = before.slice();
    after.set([1, 2, 3, 4], 30_000);

    const change = gzipSync(mixScenes(before, after));

    expect(change.length).toBeLessThan(200);
    expect(mixScenes(before, gunzipSync(change))).toEqual(after);
  });

  it("is refused when it is cut short or from another version", () => {
    expect(readSharedBrowserFrame(bytes(1, 0, 0))).toBeNull();
    expect(readSharedBrowserFrame(new Uint8Array(40).fill(7))).toBeNull();
    const header = readSharedBrowserFrame(
      packSharedBrowserFrame(
        {
          isReset: false,
          isChange: false,
          width: 1,
          height: 1,
          sceneId: 1,
          baseSceneId: 0,
          resourcesLength: 5,
          sceneLength: 5,
        },
        bytes(),
      ),
    )!.header;
    expect(splitSharedBrowserBody(header, bytes(1, 2, 3))).toBeNull();
  });
});

describe("the page size", () => {
  it.each([
    ["a small stage", { width: 360, height: 640 }, 3, { width: 1280, height: 1440 }],
    ["a laptop stage", { width: 1100, height: 700 }, 2, { width: 1650, height: 1050 }],
    ["a wide monitor", { width: 2400, height: 1200 }, 1, { width: 1920, height: 960 }],
    ["a flat strip", { width: 1400, height: 200 }, 1, { width: 1400, height: 360 }],
  ])("fits %s", (_name, stage, pixelRatio, expected) => {
    const size = pageSizeForStage(stage, pixelRatio);
    expect(size).toEqual(expected);
    expect(sharedBrowserPageSize.safeParse(size).success).toBe(true);
  });
});

describe("who may use the page", () => {
  it("is everyone in the meeting, or only the person who shared it", () => {
    const sharer = { userId: "sharer", isObserver: false };
    const other = { userId: "other", isObserver: false };
    const watcher = { userId: "sharer", isObserver: true };
    const open = { access: "everyone", controllerUserId: "sharer" } as const;
    const kept = { access: "sharer", controllerUserId: "sharer" } as const;
    expect([sharer, other, watcher].map((person) => mayUseSharedBrowser(open, person))).toEqual([true, true, false]);
    expect([sharer, other, watcher].map((person) => mayUseSharedBrowser(kept, person))).toEqual([true, false, false]);
  });
});

describe("input from a viewer", () => {
  const press = { type: "down", x: 1, y: 1, button: "left", buttons: 1, clickCount: 1, modifiers: 0 };

  it.each([
    ["nothing", []],
    ["not a list", press],
    ["an unknown kind", [{ type: "evaluate", expression: "1" }]],
    ["a point outside any page", [{ ...press, x: 9_999 }]],
    ["a point that is no number", [{ ...press, y: Number.NaN }]],
    ["too much text", [{ type: "text", text: "a".repeat(20_001) }]],
    ["too many at once", Array.from({ length: 65 }, () => press)],
  ])("refuses %s", (_name, payload) => {
    expect(sharedBrowserInputs.safeParse(payload).success).toBe(false);
  });

  it("says when the pointer has left the page, and nothing about where it went", () => {
    expect(sharedBrowserInputs.parse([{ type: "leave", x: 5, y: 5 }])).toEqual([{ type: "leave" }]);
  });

  it("keeps only the fields it knows", () => {
    expect(sharedBrowserInputs.parse([{ ...press, extra: true }])).toEqual([press]);
  });
});
