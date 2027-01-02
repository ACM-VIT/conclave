import { describe, expect, it } from "vitest";
import { PRESENTATION_TILE_ID, type MeetSelfViewCorner } from "../src/app/lib/meet-view";
import {
  LOCAL_TILE_ID,
  OVERFLOW_TILE_ID,
  resolveContentStagePlacement,
  resolveMeetingStageLayout,
  resolveTiledGridPlacement,
  type MeetingStageLayout,
  type MeetingStageTile,
  type SelfViewRequest,
} from "../src/app/lib/meeting-stage-layout";
import {
  overlapArea,
  sharePicture,
  tileControlsRect,
  type StageRect,
  type StageShare,
} from "../src/app/lib/stage-overlay";
import type { Participant } from "../src/app/lib/types";

const remote = (userId: string) => ({ userId }) as Participant;
const camera = (userId: string) => ({ kind: "remote" as const, participant: remote(userId) });

const CORNERS: MeetSelfViewCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
const WIDE_SHARE: StageShare = { aspect: 16 / 9, captureControls: false };
const CHAT_OPEN = 424;
const STAGE_CHROME = { width: 64, height: 136 };
const stageSize = (viewportWidth: number, viewportHeight: number, chatOpen: boolean) => ({
  width: viewportWidth - STAGE_CHROME.width - (chatOpen ? CHAT_OPEN - 64 : 0),
  height: viewportHeight - STAGE_CHROME.height,
});
const VIEWPORTS = [
  [1280, 900], [1280, 300], [1280, 275], [1280, 260], [1280, 245],
  [1024, 260], [1024, 245], [768, 260], [640, 300], [640, 275], [640, 260],
] as const;

type Scenario = {
  name: string;
  remotes: string[];
  pinned: string | null;
  presenting: boolean;
  spotlight: boolean;
};

const SCENARIOS: Scenario[] = [
  { name: "pinned camera with a share", remotes: ["bob", "carol"], pinned: "bob", presenting: true, spotlight: false },
  { name: "share in the sidebar", remotes: ["bob", "carol", "dave"], pinned: null, presenting: true, spotlight: false },
  { name: "share in spotlight", remotes: ["bob", "carol"], pinned: null, presenting: true, spotlight: true },
  { name: "pinned camera", remotes: ["bob", "carol", "dave", "erin"], pinned: "carol", presenting: false, spotlight: false },
  { name: "speaker in spotlight", remotes: ["bob"], pinned: null, presenting: false, spotlight: true },
  { name: "crowded sidebar", remotes: ["bob", "carol", "dave", "erin", "frank", "grace", "heidi", "ivan", "judy"], pinned: null, presenting: false, spotlight: false },
];

const resolve = (
  scenario: Scenario,
  size: { width: number; height: number },
  selfView: SelfViewRequest,
  galleryOpen = false,
  share = WIDE_SHARE,
) =>
  resolveMeetingStageLayout({
    size,
    participants: scenario.remotes.map(remote),
    preferredCamera: camera(scenario.remotes[0]),
    pinnedCamera: scenario.pinned ? camera(scenario.pinned) : null,
    share: scenario.presenting ? share : null,
    spotlight: scenario.spotlight,
    selfView,
    galleryOpen,
    maxTiles: 8,
  })!;

const placedTiles = (layout: MeetingStageLayout) => {
  const placed: Array<{ tile: MeetingStageTile | "overflow"; rect: StageRect }> = [
    { tile: layout.main, rect: layout.rects.main },
    ...layout.rail.map((tile, index) => ({ tile, rect: layout.rects.rail[index] })),
  ];
  if (layout.compactPin && layout.rects.compactPin) {
    placed.push({ tile: layout.compactPin, rect: layout.rects.compactPin });
  }
  if (layout.rects.overflow) placed.push({ tile: "overflow", rect: layout.rects.overflow });
  return placed;
};

const same = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

const stageViolations = (
  layout: MeetingStageLayout,
  scenario: Scenario,
  size: { width: number; height: number },
) => {
  const violations: string[] = [];
  const check = (holds: boolean, rule: string) => {
    if (!holds) violations.push(rule);
  };
  const placed = placedTiles(layout);
  const kinds = layout.tiles.map((tile) => tile.kind);
  const remotesPlaced = layout.tiles.flatMap((tile) =>
    tile.kind === "remote" ? [tile.participant.userId] : [],
  );
  const inside = (rect: StageRect) =>
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= size.width + 0.001 &&
    rect.y + rect.height <= size.height + 0.001;

  check(kinds.includes("presentation") === scenario.presenting, "a live share is placed");
  check(layout.hints.presentation.visible === scenario.presenting, "a placed share is reported visible");
  check(same(layout.hints.visibleRemoteIds, remotesPlaced), "visible cameras are the placed cameras");
  check(
    same(
      layout.hints.primaryIds.filter((id) => id !== PRESENTATION_TILE_ID && id !== LOCAL_TILE_ID),
      remotesPlaced,
    ),
    "primary cameras are the placed cameras",
  );
  check(
    same(
      [...layout.hints.visibleRemoteIds, ...layout.hints.hiddenIds].sort(),
      [...scenario.remotes].sort(),
    ),
    "every camera is visible or hidden, never both",
  );
  check(!scenario.pinned || remotesPlaced.includes(scenario.pinned), "a pinned camera is placed");
  check(placed.every(({ rect }) => inside(rect)), "tiles stay inside the stage");

  const { placement, rect: overlay } = layout.selfView;
  check(placement !== "none" || !scenario.spotlight, "spotlight keeps the self-view");
  const selfTiles = kinds.filter((kind) => kind === "local").length;
  check(
    selfTiles === (placement === "tile" || placement === "stage" ? 1 : 0),
    "the self-view is placed once",
  );
  check(
    (overlay !== null) === (placement === "floating" || placement === "minimized" || placement === "pill"),
    "a detached self-view has a rect",
  );
  if (!overlay) return violations;

  check(inside(overlay), "the self-view stays inside the stage");
  for (const { tile, rect } of placed) {
    if (placement === "pill") {
      if (tile === "overflow" || tile === layout.compactPin) {
        check(overlapArea(overlay, rect) === 0, "the pill keeps compact pins and overflow reachable");
      } else if (tile.kind === "presentation") {
        const topStrip = { ...rect, height: Math.min(rect.height, 48) };
        check(overlapArea(overlay, topStrip) === 0, "the pill keeps the share controls reachable");
      } else {
        check(overlapArea(overlay, tileControlsRect(rect)) === 0, "the pill keeps camera controls reachable");
      }
      continue;
    }
    if (tile !== "overflow" && (tile.kind === "presentation" || tile === layout.compactPin)) {
      check(overlapArea(overlay, rect) === 0, "the self-view covers no share or compact pin");
      continue;
    }
    check(overlapArea(overlay, tileControlsRect(rect)) === 0, "the self-view covers no tile controls");
    check(
      overlapArea(overlay, rect) * 2 <= rect.width * rect.height,
      "the self-view covers at most half a tile",
    );
  }
  return violations;
};

describe("floating self-view on the stage", () => {
  const pinnedShare = SCENARIOS[0];

  it("leaves the share and the pinned camera's Unpin control clear at 1280 x 900 with chat open", () => {
    const size = stageSize(1280, 900, true);
    const layout = resolve(pinnedShare, size, { mode: "floating", corner: "top-right" });
    const share = layout.rects.rail[layout.rail.findIndex((tile) => tile.kind === "presentation")];

    expect(layout.main).toMatchObject({ kind: "remote", participant: { userId: "bob" } });
    expect(layout.selfView.placement).toBe("floating");
    expect(layout.selfView.corner).toBe("top-left");
    expect(overlapArea(layout.selfView.rect!, share)).toBe(0);
    expect(overlapArea(layout.selfView.rect!, tileControlsRect(layout.rects.main))).toBe(0);
  });

  it("takes a free rail slot when a share is the main tile and no corner is clear", () => {
    const layout = resolve(SCENARIOS[1], stageSize(1280, 900, true), {
      mode: "floating",
      corner: "top-left",
    });

    expect(layout.main.kind).toBe("presentation");
    expect(layout.selfView).toEqual({ placement: "tile", corner: "top-left", rect: null });
    expect(layout.rail.map((tile) => tile.kind)).toEqual(["local", "remote", "remote", "remote"]);
    expect(layout.hints.hiddenIds).toEqual([]);
  });

  it("shows a compact pill instead of taking a rail slot from another camera", () => {
    const size = stageSize(1280, 300, true);
    const floating = resolve(SCENARIOS[1], size, { mode: "floating", corner: "top-left" });
    const tiled = resolve(SCENARIOS[1], size, { mode: "tile", corner: "top-left" });

    expect(tiled.rail).toEqual([]);
    expect(tiled.overflow).toBe(true);
    expect(floating.selfView.placement).toBe("pill");
    expect(overlapArea(floating.selfView.rect!, floating.rects.overflow!)).toBe(0);
    expect(floating.rail).toEqual([]);
    expect(floating.overflow).toBe(true);
  });

  it("keeps a compact self-view away from share controls in spotlight", () => {
    for (const corner of CORNERS) {
      const layout = resolve(SCENARIOS[2], stageSize(1280, 960, false), { mode: "floating", corner });
      expect(layout.selfView.placement).toBe("pill");
      const pill = layout.selfView.rect!;
      expect(pill.width * pill.height).toBeLessThanOrEqual(144 * 30);
      expect(overlapArea(pill, { ...layout.rects.main, height: 48 })).toBe(0);
      expect(overlapArea(pill, sharePicture(layout.rects.main, 16 / 9))).toBe(0);
    }
  });

  it("makes room for the presenter's zoom controls without covering the share picture", () => {
    const size = stageSize(1280, 960, false);
    const layout = resolve(SCENARIOS[2], size, { mode: "floating", corner: "bottom-right" }, false, {
      ...WIDE_SHARE,
      captureControls: true,
    });

    expect(layout.selfView).toMatchObject({ placement: "pill", corner: "bottom-left" });
    expect(overlapArea(layout.selfView.rect!, sharePicture(layout.rects.main, 16 / 9))).toBe(0);
  });

  it("leaves the compact pin reachable when the share's shape is unknown", () => {
    const size = stageSize(640, 260, true);
    const layout = resolve(pinnedShare, size, { mode: "floating", corner: "bottom-left" }, false, {
      aspect: null,
      captureControls: false,
    });

    expect(layout.selfView).toMatchObject({ placement: "pill", corner: "bottom-right" });
    expect(overlapArea(layout.selfView.rect!, layout.rects.compactPin!)).toBe(0);
    expect(layout.hints.visibleRemoteIds).toContain("bob");
  });

  it("keeps a minimized self-view available even when the regular badge cannot fit", () => {
    const layout = resolve(SCENARIOS[2], stageSize(1280, 900, false), {
      mode: "minimized",
      corner: "top-left",
    });

    expect(layout.selfView.placement).toBe("pill");
  });

  it("keeps the requested corner when it is clear", () => {
    const layout = resolve(SCENARIOS[4], stageSize(1280, 900, false), {
      mode: "floating",
      corner: "bottom-right",
    });
    expect(layout.selfView).toMatchObject({ placement: "floating", corner: "bottom-right" });
  });

  it.each(SCENARIOS)("holds every placement rule for $name", (scenario) => {
    const failures: string[] = [];
    for (const [width, height] of VIEWPORTS) {
      for (const chatOpen of [true, false]) {
        const size = stageSize(width, height, chatOpen);
        for (const corner of CORNERS) {
          for (const mode of ["floating", "minimized", "tile"] as const) {
            const layout = resolve(scenario, size, { mode, corner });
            if (mode !== "tile" && layout.selfView.placement === "none") {
              failures.push(`${width}x${height} chat ${chatOpen} ${mode} ${corner}: self-view missing`);
            }
            for (const rule of stageViolations(layout, scenario, size)) {
              failures.push(`${width}x${height} chat ${chatOpen} ${mode} ${corner}: ${rule}`);
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it.each(SCENARIOS)("holds every placement rule across stage sizes for $name", (scenario) => {
    const failures: string[] = [];
    for (let width = 180; width <= 1500; width += 41) {
      for (let height = 100; height <= 900; height += 37) {
        const size = { width, height };
        for (const corner of CORNERS) {
          for (const mode of ["floating", "minimized"] as const) {
            const layout = resolve(scenario, size, { mode, corner });
            for (const rule of stageViolations(layout, scenario, size)) {
              failures.push(`${width}x${height} ${mode} ${corner}: ${rule}`);
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("counts gallery cameras as visible but not primary while the gallery is open", () => {
    const crowded = SCENARIOS[5];
    const size = stageSize(1280, 900, true);
    const closed = resolve(crowded, size, { mode: "tile", corner: "bottom-right" });
    const open = resolve(crowded, size, { mode: "tile", corner: "bottom-right" }, true);

    expect(closed.overflow).toBe(true);
    expect(closed.hints.hiddenIds.length).toBeGreaterThan(0);
    expect(open.hints.hiddenIds).toEqual([]);
    expect([...open.hints.visibleRemoteIds].sort()).toEqual([...crowded.remotes].sort());
    expect(open.hints.primaryIds).toEqual(closed.hints.primaryIds);
  });

  it("keeps the requested self-view until the stage is measured", () => {
    const layout = resolve(pinnedShare, { width: 0, height: 0 }, { mode: "floating", corner: "top-right" });
    expect(layout.selfView).toEqual({ placement: "floating", corner: "top-right", rect: null });
  });
});

describe("people beside a shared screen", () => {
  const windows = [
    { name: "1280 x 720", size: stageSize(1280, 720, false) },
    { name: "1440 x 900", size: stageSize(1440, 900, false) },
    { name: "1920 x 1080", size: stageSize(1920, 1080, false) },
    { name: "a 390 x 844 phone", size: { width: 326, height: 676 } },
  ];

  it.each(windows.flatMap((window) => [1, 2, 4, 7].map((others) => ({ ...window, others }))))(
    "shows equal tiles and counts the rest at $name with $others others",
    ({ size, others }) => {
      const remotes = ["bob", "carol", "dave", "erin", "frank", "grace", "heidi"].slice(0, others);
      const layout = resolve(
        { name: "share", remotes, pinned: null, presenting: true, spotlight: false },
        size,
        { mode: "tile", corner: "bottom-right" },
      );
      const people = [...layout.rects.rail, ...(layout.rects.overflow ? [layout.rects.overflow] : [])];
      const share = sharePicture(layout.rects.main, 16 / 9);
      const whole = { width: Math.min(size.width, size.height * (16 / 9)) };

      expect(layout.main.kind).toBe("presentation");
      expect(layout.rail[0].kind === "local").toBe(layout.split.mode === "side" || others <= 2);
      expect(layout.hints.visibleRemoteIds.length).toBeGreaterThanOrEqual(Math.min(others, 2));
      expect(layout.hints.visibleRemoteIds.length + layout.hints.hiddenIds.length).toBe(others);
      expect(layout.rects.overflow !== null).toBe(layout.hints.hiddenIds.length > 0);
      expect(new Set(people.map(({ width, height }) => `${width}x${height}`)).size).toBe(1);
      if (layout.split.mode === "side") expect(people[0].width / people[0].height).toBeCloseTo(16 / 9, 1);
      expect(share.width / whole.width).toBeGreaterThan(0.85);
    },
  );

  it("gives the last places to other people when the rail is too short for everyone", () => {
    const layout = resolve(SCENARIOS[1], { width: 900, height: 290 }, { mode: "tile", corner: "bottom-right" });

    expect(layout.rail.map((tile) => tile.kind)).toEqual(["remote"]);
    expect(layout.rects.overflow).not.toBeNull();
  });

  it("does not hide anybody to make room for your own picture", () => {
    const layout = resolve(SCENARIOS[1], { width: 1216, height: 430 }, { mode: "tile", corner: "bottom-right" });

    expect(layout.hints.visibleRemoteIds).toEqual(["bob", "carol", "dave"]);
    expect(layout.rects.overflow).toBeNull();
  });
});

describe("floating self-view on the tiled grid", () => {
  const size = { width: 1216, height: 664 };
  const half = (size.width - 12) / 2;
  const tiles = [
    { id: PRESENTATION_TILE_ID, rect: { x: 0, y: 163, width: half, height: 338 } },
    { id: "bob", rect: { x: half + 12, y: 163, width: half, height: 338 } },
  ];

  it.each(CORNERS)("never covers a share tile from %s", (corner) => {
    const placement = resolveTiledGridPlacement({
      size,
      tiles,
      hiddenIds: [],
      galleryOpen: false,
      share: WIDE_SHARE,
      selfView: { mode: "floating", corner },
    });

    expect(placement.selfView.placement).toBe("floating");
    expect(placement.selfView.corner).toBe(corner);
    expect(overlapArea(placement.selfView.rect!, tiles[0].rect)).toBe(0);
    expect(placement.hints).toEqual({
      visibleRemoteIds: ["bob"],
      primaryIds: [PRESENTATION_TILE_ID, "bob"],
      hiddenIds: [],
      presentation: { visible: true, primary: true },
    });
  });

  it("moves off a share that fills its corner", () => {
    const full = [
      { id: PRESENTATION_TILE_ID, rect: { x: 0, y: 0, width: half, height: size.height } },
      { id: "bob", rect: { x: half + 12, y: 0, width: half, height: size.height } },
    ];
    const placement = resolveTiledGridPlacement({
      size,
      tiles: full,
      hiddenIds: [],
      galleryOpen: false,
      share: WIDE_SHARE,
      selfView: { mode: "floating", corner: "bottom-left" },
    });

    expect(placement.selfView.corner).toBe("bottom-right");
    expect(overlapArea(placement.selfView.rect!, full[0].rect)).toBe(0);
  });

  it("keeps a compact pill when no corner fits the floating preview", () => {
    const size = { width: 320, height: 180 };
    const cameraRects = ["bob", "carol", "dave", "erin"].map((id, index) => ({
      id,
      rect: { x: (index % 2) * 166, y: Math.floor(index / 2) * 96, width: 154, height: 84 },
    }));
    for (const corner of CORNERS) {
      const placement = resolveTiledGridPlacement({
        size,
        tiles: cameraRects,
        hiddenIds: [],
        galleryOpen: false,
        share: null,
        selfView: { mode: "floating", corner },
      });

      expect(placement.selfView.placement).toBe("pill");
      for (const { rect } of cameraRects) {
        expect(overlapArea(placement.selfView.rect!, tileControlsRect(rect))).toBe(0);
      }
      expect(placement.hints.visibleRemoteIds).toEqual(["bob", "carol", "dave", "erin"]);
    }
  });

  it("switches the overlay footprint when scrolling brings a full share under it", () => {
    const input = {
      size: { width: 300, height: 180 },
      tiles: [{ id: PRESENTATION_TILE_ID, rect: { x: 0, y: 180, width: 300, height: 180 } }],
      hiddenIds: [],
      galleryOpen: false,
      share: WIDE_SHARE,
      selfView: { mode: "floating", corner: "bottom-right" } as const,
    };

    expect(resolveTiledGridPlacement(input).selfView.placement).toBe("floating");
    const scrolled = resolveTiledGridPlacement({ ...input, scrollTop: 180 });
    expect(scrolled.selfView).toMatchObject({ placement: "pill", corner: "bottom-right" });
    expect(scrolled.hints.presentation).toEqual({ visible: true, primary: true });
  });

  it("reports overflow cameras hidden until the gallery opens", () => {
    const grid = [
      { id: LOCAL_TILE_ID, rect: { x: 0, y: 0, width: half, height: 300 } },
      { id: "bob", rect: { x: half + 12, y: 0, width: half, height: 300 } },
      { id: OVERFLOW_TILE_ID, rect: { x: 0, y: 312, width: half, height: 300 } },
    ];
    const closed = resolveTiledGridPlacement({
      size,
      tiles: grid,
      hiddenIds: ["carol", "dave"],
      galleryOpen: false,
      share: null,
      selfView: { mode: "tile", corner: "bottom-right" },
    });
    const open = resolveTiledGridPlacement({
      size,
      tiles: grid.slice(0, 2),
      hiddenIds: ["carol", "dave"],
      galleryOpen: true,
      share: null,
      selfView: { mode: "tile", corner: "bottom-right" },
    });

    expect(closed.selfView.placement).toBe("tile");
    expect(closed.hints.visibleRemoteIds).toEqual(["bob"]);
    expect(closed.hints.hiddenIds).toEqual(["carol", "dave"]);
    expect(open.hints.visibleRemoteIds).toEqual(["bob", "carol", "dave"]);
    expect(open.hints.hiddenIds).toEqual([]);
  });
});

describe("app and shared browser stage", () => {
  const participants = ["bob", "carol"].map(remote);

  it("reports no camera visible when the stage has no room for a rail", () => {
    const placement = resolveContentStagePlacement({
      size: { width: 216, height: 139 },
      participants,
      railAllowed: true,
      railWindow: null,
    });

    expect(placement.split.mode).toBe("main-only");
    expect(placement.rail).toEqual([]);
    expect(placement.hints).toEqual({
      visibleRemoteIds: [],
      primaryIds: [],
      hiddenIds: ["bob", "carol"],
      presentation: { visible: false, primary: false },
    });
  });

  it("reports no camera visible when the viewport rules out the rail", () => {
    const placement = resolveContentStagePlacement({
      size: { width: 1216, height: 664 },
      participants,
      railAllowed: false,
      railWindow: null,
    });

    expect(placement.rail).toEqual([]);
    expect(placement.hints.visibleRemoteIds).toEqual([]);
    expect(placement.hints.hiddenIds).toEqual(["bob", "carol"]);
  });

  it("reports only the rail cameras inside the rail's scroll window", () => {
    const crowd = ["bob", "carol", "dave", "erin"].map(remote);
    const resolveWindow = (first: number, last: number) =>
      resolveContentStagePlacement({
        size: { width: 1216, height: 164 },
        participants: crowd,
        railAllowed: true,
        railWindow: { first, last },
      }).hints;

    expect(resolveWindow(0, 1)).toMatchObject({
      visibleRemoteIds: ["bob"],
      primaryIds: [LOCAL_TILE_ID, "bob"],
      hiddenIds: ["carol", "dave", "erin"],
    });
    expect(resolveWindow(3, 4)).toMatchObject({
      visibleRemoteIds: ["dave", "erin"],
      primaryIds: ["dave", "erin"],
      hiddenIds: ["bob", "carol"],
    });
    expect(resolveWindow(-1, -1)).toMatchObject({
      visibleRemoteIds: [],
      primaryIds: [],
      hiddenIds: ["bob", "carol", "dave", "erin"],
    });
  });

  it("reports every rail camera visible and primary when the rail is shown", () => {
    const placement = resolveContentStagePlacement({
      size: { width: 1216, height: 664 },
      participants,
      railAllowed: true,
      railWindow: null,
    });

    expect(placement.split.mode).toBe("side");
    expect(placement.rail.map((tile) => tile.kind)).toEqual(["local", "remote", "remote"]);
    expect(placement.hints).toEqual({
      visibleRemoteIds: ["bob", "carol"],
      primaryIds: [LOCAL_TILE_ID, "bob", "carol"],
      hiddenIds: [],
      presentation: { visible: false, primary: false },
    });
  });
});
