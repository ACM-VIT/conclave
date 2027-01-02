// @vitest-environment happy-dom
import { act, type SetStateAction } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import GridLayout from "../src/app/components/GridLayout";
import MeetViewPanel from "../src/app/components/MeetViewPanel";
import {
  DEFAULT_MEET_VIEW_SETTINGS,
  type MeetSelfViewCorner,
  type MeetSelfViewMode,
  type MeetViewMode,
  type MeetViewSettings,
} from "../src/app/lib/meet-view";
import { useShareFullscreen, type ShareFullscreen } from "../src/app/hooks/useShareFullscreen";
import { overlapArea, tileControlsRect, type StageRect } from "../src/app/lib/stage-overlay";
import type { Participant } from "../src/app/lib/types";

vi.mock("../src/app/components/games/GameTileOverlay", () => ({
  default: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const liveVideo = (id: string) => {
  const track = {
    kind: "video",
    id,
    enabled: true,
    muted: false,
    readyState: "live",
    getSettings: () => ({ width: 1280, height: 720 }),
    addEventListener: () => {},
    removeEventListener: () => {},
    stop: () => {},
  } as unknown as MediaStreamTrack;
  return Object.assign(new MediaStream(), {
    getTracks: () => [track],
    getVideoTracks: () => [track],
    getAudioTracks: () => [],
  });
};

const cameraParticipant = (userId: string): Participant => ({
  userId,
  videoStream: liveVideo(`camera-${userId}`),
  audioStream: null,
  screenShareStream: null,
  screenShareAudioStream: null,
  audioProducerId: null,
  videoProducerId: `producer-${userId}`,
  screenShareProducerId: null,
  screenShareAudioProducerId: null,
  isMuted: true,
  isCameraOff: false,
  isVideoAdaptivelyPaused: false,
  isHandRaised: false,
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let gridSize = { width: 0, height: 0 };

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-meet-view-layout")
        ? new DOMRect(0, 0, gridSize.width, gridSize.height)
        : measure.call(this);
    },
  );
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

const DESKTOP = { width: 1312, height: 752 };

function stageHarness(
  remoteIds: string[],
  selfViewMode: MeetSelfViewMode,
  selfViewCorner: MeetSelfViewCorner = DEFAULT_MEET_VIEW_SETTINGS.selfViewCorner,
  awayId?: string,
) {
  gridSize = DESKTOP;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const participants = new Map(remoteIds.map((id) => [id, {
    ...cameraParticipant(id),
    ...(id === awayId ? { connectionStatus: { state: "reconnecting" as const } } : {}),
  }]));
  let settings: MeetViewSettings = { ...DEFAULT_MEET_VIEW_SETTINGS, selfViewMode, selfViewCorner };
  let draw = () => {};
  const setSettings = (update: SetStateAction<MeetViewSettings>) => {
    settings = typeof update === "function" ? update(settings) : update;
    draw();
  };
  return (
    mode: MeetViewMode,
    size = DESKTOP,
    presenting = false,
    speaker = mode === "auto" ? remoteIds[0] ?? null : null,
    shareFullscreen?: ShareFullscreen,
  ) => {
    gridSize = size;
    settings = { ...settings, mode };
    draw = () => root!.render(
      <>
        <GridLayout
          localStream={null}
          isCameraOff
          isMuted
          isHandRaised={false}
          participants={participants}
          userEmail="local"
          currentUserId="local"
          isMirrorCamera={false}
          activeSpeakerId={speaker}
          getDisplayName={(id) => id}
          viewSettings={settings}
          onViewSettingsChange={setSettings}
          isMobile={false}
          presentationStream={presenting ? screen : null}
          presenterName="carol"
          presentationPresenterId="carol"
          sidePanelReserve={DESKTOP.width - size.width}
          shareFullscreen={shareFullscreen}
        />
        <MeetViewPanel settings={settings} onSettingsChange={setSettings} onClose={() => {}} />
      </>,
    );
    act(draw);
    return host!.querySelector<HTMLElement>("[data-meet-view-layout]")!;
  };
}

function pinRemote(grid: HTMLElement, id: string) {
  const pin = grid.querySelector<HTMLButtonElement>(
    `[data-userid="${id}"] button[aria-label="Pin to spotlight"]`,
  );
  expect(pin).not.toBeNull();
  act(() => pin!.click());
}

const renderPinnedShare = (mode: MeetViewMode, size: { width: number; height: number }) => {
  const render = stageHarness(["bob", "carol"], "auto");
  pinRemote(render("sidebar"), "bob");
  const grid = render(mode, size, true);
  const presentation = grid.querySelector<HTMLElement>("[data-meet-presentation-tile]");
  return {
    split: grid.querySelector("[data-meet-stage-split]")?.getAttribute("data-meet-stage-split"),
    main: grid.querySelector("[data-meet-stage-main]")?.getAttribute("data-meet-stage-main"),
    presentation,
    presentationInRail: Boolean(presentation?.closest("[data-meet-stage-rail]")),
    presentationPin:
      presentation?.querySelector<HTMLButtonElement>('button[aria-label="Pin to spotlight"], button[aria-label="Unpin"]') ?? null,
  };
};

const screen = liveVideo("screen");

const MODES = ["sidebar", "tiled", "auto", "spotlight"] as const;

it.each(MODES.flatMap((mode) => [
  { mode, size: { width: 248, height: 171 }, split: "main-only" },
  { mode, size: { width: 248, height: 196 }, split: "main-only" },
  { mode, size: { width: 248, height: 600 }, split: "stack" },
  { mode, size: DESKTOP, split: "side" },
]))(
  "keeps the live presentation and its pin in $mode view with a $split split",
  ({ mode, size, split }) => {
    const view = renderPinnedShare(mode, size);

    expect(view.presentation).not.toBeNull();
    expect(view.presentation?.closest(".hidden")).toBeNull();
    expect(view.split).toBe(split);
    expect(view.main).toBe(split === "side" ? "bob" : "__presentation__");
    expect(view.presentationInRail).toBe(split === "side");
    expect(view.presentationPin?.disabled).toBe(false);
    act(() => view.presentationPin!.click());
    expect(host!.querySelector('[data-meet-presentation-tile] button[aria-label="Unpin"]')).not.toBeNull();
  },
);

const REMOTES = ["bob", "carol", "dave", "erin"];
const SELF_VIEWS = ["floating", "tile"] as const;
const STAGE_SIZES = [{ width: 248, height: 600 }, { width: 248, height: 196 }];

it.each(MODES.flatMap((mode) => SELF_VIEWS.flatMap((selfViewMode) =>
  REMOTES.flatMap((id) => STAGE_SIZES.map((size) => ({ mode, selfViewMode, id, size, height: size.height }))),
)))("keeps $id visible and unpinnable during a share in $mode with $selfViewMode self-view at height $height", ({
  mode, selfViewMode, id, size,
}) => {
  const render = stageHarness(REMOTES, selfViewMode);
  pinRemote(render("sidebar"), id);
  const grid = render(mode, size, true);
  const tile = grid.querySelector<HTMLElement>(`.acm-video-tile[data-userid="${id}"]`);
  const button = tile?.querySelector<HTMLButtonElement>('button[aria-label="Unpin"]');

  expect(grid.querySelector("[data-meet-stage-main] [data-meet-presentation-tile]")).not.toBeNull();
  expect(button, "pin is not in a rendered camera tile").toBeInstanceOf(HTMLButtonElement);
  expect(tile?.closest(".hidden")).toBeNull();
  expect(grid.getAttribute("data-meet-room-tiling-visible-ids")?.split(",")).toContain(id);
  expect(grid.getAttribute("data-meet-room-tiling-primary-ids")?.split(",")).toContain(id);
  if (size.height === 600) {
    expect(tile?.closest("[data-meet-stage-rail]")).not.toBeNull();
    expect(grid.querySelector("[data-meet-stage-rail] .acm-video-tile")).toBe(tile);
  }
  act(() => button!.click());
  expect(grid.querySelector(`.acm-video-tile[data-userid="${id}"] button[aria-label="Unpin"]`)).toBeNull();
});

it.each(MODES.flatMap((mode) => SELF_VIEWS.map((selfViewMode) => ({ mode, selfViewMode }))))(
  "reports only rendered cameras in $mode with $selfViewMode self-view at 248 x 196",
  ({ mode, selfViewMode }) => {
    const remoteIds = REMOTES.slice(0, 2);
    const grid = stageHarness(remoteIds, selfViewMode)(mode, STAGE_SIZES[1]);
    const rendered = remoteIds.filter((id) =>
      [...grid.querySelectorAll(`.acm-video-tile[data-userid="${id}"]`)]
        .some((tile) => !tile.closest('.hidden, [aria-hidden="true"]')),
    );
    const visible = grid.getAttribute("data-meet-room-tiling-visible-ids")?.split(",").filter(Boolean) ?? [];
    expect.soft(visible.sort()).toEqual(rendered);
    const primary = grid.getAttribute("data-meet-room-tiling-primary-ids")?.split(",") ?? [];
    expect(primary.filter((id) => remoteIds.includes(id)).sort()).toEqual(rendered);
  },
);

it("keeps people beside a share in Auto and drops them when the rail cannot fit", () => {
  const render = stageHarness(["bob", "carol"], "auto");
  const desktop = render("auto", DESKTOP, true);
  const railTiles = [...desktop.querySelectorAll<HTMLElement>("[data-meet-stage-rail] > *")];
  expect(railTiles).toHaveLength(3);
  expect(new Set(railTiles.map((tile) => `${tile.style.width} ${tile.style.height}`)).size).toBe(1);
  expect(desktop.getAttribute("data-meet-room-tiling-visible-ids")).toBe("bob,carol");

  const narrow = render("auto", STAGE_SIZES[1], true);
  expect(narrow.querySelector('[data-meet-stage-split="main-only"]')).not.toBeNull();
  expect(narrow.querySelector("[data-meet-stage-main] [data-meet-presentation-tile]")).not.toBeNull();
  expect(narrow.querySelector(".acm-video-tile[data-userid]")).toBeNull();
  expect(narrow.getAttribute("data-meet-room-tiling-visible-ids")).toBe("");
  expect(narrow.getAttribute("data-meet-room-tiling-primary-ids")).toBe("__presentation__");
});

it.each(["auto", "tiled"] as const)("names the presenter outside the shared picture in %s view", (mode) => {
  const grid = stageHarness(["bob", "carol"], "auto")(mode, DESKTOP, true);
  const label = [...grid.querySelectorAll("[data-meet-presentation-tile] span")]
    .find((element) => element.textContent === "carol is presenting");
  const picture = grid.querySelector("[data-meet-presentation-video]")!.parentElement!;

  expect(label).toBeDefined();
  expect(picture.contains(label!)).toBe(false);
  expect(picture.querySelector("button")).toBeNull();
});

const chooseLayout = (label: string) => {
  const option = [...host!.querySelectorAll<HTMLButtonElement>('[data-testid="meet-view-panel"] button[aria-pressed]')]
    .find((button) => button.textContent === label);
  act(() => option!.click());
};
const shownPeople = () =>
  [...host!.querySelectorAll<HTMLElement>(".acm-video-tile[data-userid]")].map((tile) => tile.dataset.userid).sort();

it.each(["bob", "yourself"])("keeps the others beside %s when pinned, and Tiled ends the pin", (pinned) => {
  const grid = stageHarness(["bob", "carol", "dave"], "auto")("auto");
  if (pinned === "bob") pinRemote(grid, "bob");
  else act(() => grid.querySelector<HTMLButtonElement>('button[aria-label="Pin to spotlight"]')!.click());

  expect(shownPeople()).toEqual(["bob", "carol", "dave"]);
  expect(grid.querySelector("[data-meet-stage-main]")?.getAttribute("data-meet-stage-main")).toBe(
    pinned === "bob" ? "bob" : "local",
  );

  chooseLayout("Tiled");
  expect(host!.querySelector("[data-meet-stage-split]")).toBeNull();
  expect(host!.querySelector('button[aria-label="Unpin"]')).toBeNull();
  expect(shownPeople()).toEqual(["bob", "carol", "dave"]);
});

it("shows only a pinned share until another layout is chosen", () => {
  const grid = stageHarness(["bob", "carol"], "auto")("auto", DESKTOP, true);
  act(() => grid.querySelector<HTMLButtonElement>('[data-meet-presentation-tile] button[aria-label="Pin to spotlight"]')!.click());
  expect(shownPeople()).toEqual([]);

  chooseLayout("Sidebar");
  expect(shownPeople()).toEqual(["bob", "carol"]);
});

it("fills the screen with the share, downloads no camera behind it and gives the way back", () => {
  const toggle = vi.fn();
  const render = stageHarness(["bob", "carol"], "auto");
  const open = { isOpen: true, isChromeHidden: false, toggle, headerRef: { current: null } };
  const grid = render("auto", DESKTOP, true, null, { ...open, isOpen: false });
  const picture = () => grid.querySelector("[data-meet-presentation-video]")!.parentElement!;
  act(() => picture().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  act(() => grid.querySelector<HTMLButtonElement>('button[aria-label="Full screen"]')!.click());
  expect(toggle).toHaveBeenCalledTimes(2);

  render("auto", DESKTOP, true, null, open);
  expect(published().stage.rects!.main).toEqual({ x: 0, y: 0, ...DESKTOP });
  expect(shownPeople()).toEqual([]);
  expect(grid.getAttribute("data-meet-room-tiling-visible-ids")).toBe("");
  expect(host!.querySelector("[data-meet-detached-self-view]")).toBeNull();
  const wayBack = () => grid.querySelector<HTMLButtonElement>('button[aria-label="Exit full screen"]')!;
  act(() => wayBack().click());
  expect(toggle).toHaveBeenCalledTimes(3);
  expect(wayBack().closest("[inert]")).toBeNull();

  render("auto", DESKTOP, true, null, { ...open, isChromeHidden: true });
  expect(wayBack().closest("[inert]")).not.toBeNull();
});

it("leaves full screen with Escape, with the browser and when the share ends", async () => {
  let fullscreenElement: Element | null = null;
  const changed = () => document.dispatchEvent(new Event("fullscreenchange"));
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreenElement });
  document.documentElement.requestFullscreen = async () => {
    fullscreenElement = document.documentElement;
    changed();
  };
  document.exitFullscreen = async () => {
    fullscreenElement = null;
    changed();
  };
  const controls = { current: null };
  let state: ShareFullscreen;
  const Probe = ({ sharing }: { sharing: boolean }) => {
    state = useShareFullscreen(sharing, controls);
    return null;
  };
  host = document.createElement("div");
  root = createRoot(host);
  const show = (sharing: boolean) => act(async () => root!.render(<Probe sharing={sharing} />));
  const open = () => act(async () => state.toggle());

  await show(true);
  await open();
  expect(state!.isOpen).toBe(true);
  await act(() => document.exitFullscreen());
  expect(state!.isOpen).toBe(false);

  await open();
  await show(false);
  expect(fullscreenElement).toBeNull();

  document.documentElement.requestFullscreen = () => Promise.reject(new Error("not allowed"));
  await show(true);
  await open();
  expect(state!.isOpen).toBe(true);
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(state!.isOpen).toBe(false);
});

it("brings a hidden person who talks beside the shared screen", () => {
  vi.useFakeTimers();
  try {
    const remoteIds = ["bob", "carol", "dave", "erin", "frank", "grace", "heidi"];
    const render = stageHarness(remoteIds, "auto");
    const visible = (grid: HTMLElement) =>
      grid.getAttribute("data-meet-room-tiling-visible-ids")!.split(",");
    const before = visible(render("auto", DESKTOP, true));
    expect(before).not.toContain("heidi");

    const grid = render("auto", DESKTOP, true, "heidi");
    act(() => vi.advanceTimersByTime(10_000));
    expect(visible(grid)).toContain("heidi");
    expect(visible(grid).slice(0, -1)).toEqual(before.slice(0, -1));
  } finally {
    vi.useRealTimers();
  }
});

type PublishedStage = {
  focusIds: string[];
  selfView: { placement: string; placedCorner: MeetSelfViewCorner; rect: StageRect | null };
  stage: { rects: { main: StageRect; rail: StageRect[] } | null };
  visibleRemoteIds: string[];
  presentation: { visible: boolean };
};
const published = () =>
  (window as unknown as { __conclaveGetMeetRoomTilingDebug: () => { current: PublishedStage } })
    .__conclaveGetMeetRoomTilingDebug().current;

const CHAT_OPEN_DESKTOP = { width: 888, height: 796 };

it.each(["top-right", "bottom-right", "top-left", "bottom-left"] as const)(
  "keeps the floating self-view off the share and the Unpin control from %s",
  (corner) => {
    const render = stageHarness(["bob", "carol"], "floating", corner);
    pinRemote(render("sidebar"), "bob");
    const grid = render("sidebar", CHAT_OPEN_DESKTOP, true);
    const { selfView, stage, presentation } = published();
    const floating = host!.querySelector<HTMLElement>("[data-meet-floating-self-view]");

    expect(grid.querySelector("[data-meet-stage-rail] [data-meet-presentation-tile]")).not.toBeNull();
    expect(presentation.visible).toBe(true);
    expect(selfView.placement).toBe("floating");
    expect(floating?.getAttribute("data-meet-self-view-corner")).toBe(selfView.placedCorner);
    expect(floating?.style.width).toBe(`${selfView.rect!.width}px`);
    expect(overlapArea(selfView.rect!, stage.rects!.rail[0])).toBe(0);
    expect(overlapArea(selfView.rect!, tileControlsRect(stage.rects!.main))).toBe(0);
  },
);

it("renders the compact self-view on a full share and restores the preview when it fits", () => {
  const render = stageHarness(["bob", "carol"], "floating", "top-right");
  const grid = render("spotlight", DESKTOP, true);

  expect(grid.querySelector("[data-meet-stage-main] [data-meet-presentation-tile]")).not.toBeNull();
  expect(host!.querySelector("[data-meet-floating-self-view]")).toBeNull();
  expect(grid.getAttribute("data-meet-view-self-view-placement")).toBe("pill");
  const pill = host!.querySelector<HTMLElement>('[data-meet-detached-self-view="pill"]');
  const { selfView } = published();
  expect(pill?.getAttribute("aria-label")).toBe("Compact self-view");
  expect(pill?.style.width).toBe(`${selfView.rect!.width}px`);
  expect(pill?.style.height).toBe(`${selfView.rect!.height}px`);

  const restored = render("spotlight", DESKTOP);
  expect(restored.getAttribute("data-meet-view-self-view-requested")).toBe("floating");
  expect(host!.querySelector("[data-meet-floating-self-view]")).not.toBeNull();
  expect(host!.querySelector('[data-meet-detached-self-view="pill"]')).toBeNull();
});

it("does not carry an in-flight tiled animation into the pinned stage", () => {
  const render = stageHarness(["bob", "carol"], "floating");
  const tiled = render("tiled", DESKTOP, true);
  const shareTile = tiled.querySelector<HTMLElement>("[data-meet-presentation-tile]")!.parentElement!;
  shareTile.style.transform = "translate3d(-180px, 0, 0)";

  pinRemote(tiled, "bob");
  const stage = tiled.querySelector<HTMLElement>("[data-meet-stage-split]")!;

  expect(stage.style.transform).toBe("");
  expect(stage.querySelector("[data-meet-presentation-tile]")).not.toBeNull();
  expect(stage.querySelector('button[aria-label="Unpin"]')).not.toBeNull();
});

it("names no hidden camera as a focus", () => {
  const render = stageHarness(["bob", "carol"], "floating");
  const desktop = render("auto", DESKTOP, true);
  expect(desktop.getAttribute("data-meet-room-tiling-visible-ids")?.split(",")).toContain("bob");
  expect(published().focusIds).toContain("bob");

  const narrow = render("auto", STAGE_SIZES[1], true);
  expect(narrow.getAttribute("data-meet-room-tiling-visible-ids")).toBe("");
  expect(published().focusIds).toEqual([]);
});

it.each([
  [undefined, "carol is presenting"],
  ["carol", "carol is reconnecting"],
])("says on the shared screen what its presenter is doing when %s is away", (awayId, words) => {
  const grid = stageHarness(["carol"], "auto", undefined, awayId)("auto", DESKTOP, true);
  expect(grid.querySelector("[data-meet-presentation-tile]")?.textContent).toBe(words);
});
