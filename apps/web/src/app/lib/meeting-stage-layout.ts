import { computeStageRailLayout } from "@conclave/meeting-core";
import {
  DEFAULT_MEET_VIEW_SETTINGS,
  PRESENTATION_TILE_ID,
  type MeetSelfViewCorner,
} from "./meet-view";
import type { Participant } from "./types";
import {
  placeCompactStageOverlay,
  placeStageOverlay,
  type StageOverlayForm,
  type StageRect,
  type StageShare,
  type StageSurface,
} from "./stage-overlay";
import {
  PARTICIPANT_RAIL,
  SHARE_HEADER_HEIGHT,
  STAGE_GAP,
  chooseStageSplit,
  type StageSize,
  type StageSplit,
} from "./stage-split";

export const LOCAL_TILE_ID = "local";
export const OVERFLOW_TILE_ID = "overflow";

type CameraTile =
  | { kind: "local" }
  | { kind: "remote"; participant: Participant };

export type MeetingStageTile = CameraTile | { kind: "presentation" };

export interface SelfViewRequest {
  mode: "tile" | "floating" | "minimized" | "hidden";
  corner: MeetSelfViewCorner;
}

export interface SelfViewPlacement {
  placement: "stage" | "tile" | "floating" | "minimized" | "pill" | "none";
  corner: MeetSelfViewCorner;
  rect: StageRect | null;
}

export interface StageHints {
  visibleRemoteIds: string[];
  primaryIds: string[];
  hiddenIds: string[];
  presentation: { visible: boolean; primary: boolean };
}

export interface StagePlacement {
  selfView: SelfViewPlacement;
  hints: StageHints;
}

interface MeetingStageLayoutInput {
  size: StageSize;
  participants: readonly Participant[];
  preferredCamera: CameraTile | null;
  pinnedCamera: CameraTile | null;
  share: StageShare | null;
  spotlight: boolean;
  selfView: SelfViewRequest;
  galleryOpen: boolean;
  maxTiles: number;
}

const TILE_ASPECT = 16 / 9;
const RAIL_STACK_PADDING = 4;
const RAIL_STACK_TILE_MIN_WIDTH = 88;
const SELF_TILE_NEIGHBOURS = 2;
const COMPACT_PIN_MAX: StageSize = { width: 112, height: 72 };
const COMPACT_PIN_RATIO: StageSize = { width: 0.48, height: 0.6 };

const isMeasured = (size: StageSize) => size.width > 0 && size.height > 0;

const tileId = (tile: MeetingStageTile) =>
  tile.kind === "presentation"
    ? PRESENTATION_TILE_ID
    : tile.kind === "local"
      ? LOCAL_TILE_ID
      : tile.participant.userId;

const remoteIds = (tiles: readonly MeetingStageTile[]) =>
  tiles.flatMap((tile) => (tile.kind === "remote" ? [tile.participant.userId] : []));

const railRun = (size: StageSize, split: StageSplit) =>
  split.mode === "stack"
    ? { length: size.width, tile: RAIL_STACK_TILE_MIN_WIDTH }
    : { length: size.height, tile: Math.min(Math.floor(split.railSize / TILE_ASPECT), size.height) };

function placeStageTiles(
  {
    size,
    participants,
    preferredCamera,
    pinnedCamera,
    share,
    spotlight,
    maxTiles,
  }: MeetingStageLayoutInput,
  tileSelfView: boolean,
) {
  const split = chooseStageSplit(size, PARTICIPANT_RAIL, share && !pinnedCamera
    ? { aspect: share.aspect ?? TILE_ASPECT, headerHeight: SHARE_HEADER_HEIGHT }
    : { aspect: TILE_ASPECT, headerHeight: 0 });
  const railAvailable = !spotlight && split.mode !== "main-only";
  const presentation = { kind: "presentation" } as const;
  const main = share && (!pinnedCamera || split.mode !== "side" || !railAvailable)
    ? presentation
    : pinnedCamera ?? preferredCamera;

  if (!main) return null;

  const displacedPin = main.kind === "presentation" ? pinnedCamera : null;
  const requiredRailTile = railAvailable
    ? displacedPin ?? (share && main.kind !== "presentation" ? presentation : null)
    : null;
  const compactPin = railAvailable ? null : displacedPin;
  const placedTiles = [main, requiredRailTile, compactPin];
  const placedRemoteIds = new Set(placedTiles.flatMap((tile) =>
    tile?.kind === "remote" ? [tile.participant.userId] : [],
  ));
  const candidates = participants.filter((participant) => !placedRemoteIds.has(participant.userId));
  const run = railRun(size, split);
  const railBudget = Math.max(0, maxTiles - 1);
  const fitRail = (fixedTileCount: number) =>
    computeStageRailLayout({
      candidateCount: candidates.length,
      fixedTileCount,
      maxTiles: railBudget,
      railHeight: railAvailable ? run.length : 0,
      tileHeight: run.tile,
      gap: STAGE_GAP,
    });
  const requiredCount = Number(Boolean(requiredRailTile));
  const beside = fitRail(requiredCount + 1);
  const hasRoomForSelf = Math.min(beside.slotCount, railBudget) > requiredCount &&
    beside.remoteCapacity >= Math.min(candidates.length, SELF_TILE_NEIGHBOURS);
  const localInRail = railAvailable &&
    tileSelfView &&
    !placedTiles.some((tile) => tile?.kind === "local") &&
    (!isMeasured(size) || hasRoomForSelf);
  const fixedCount = requiredCount + Number(localInRail);
  const capacity = fitRail(fixedCount);
  const rail: MeetingStageTile[] = [
    ...(requiredRailTile ? [requiredRailTile] : []),
    ...(localInRail ? [{ kind: "local" } as const] : []),
    ...candidates.slice(0, capacity.remoteCapacity).map((participant) => ({ kind: "remote" as const, participant })),
  ];
  const hiddenParticipants = candidates.slice(capacity.remoteCapacity);
  const tiles = [main, ...rail, compactPin].filter((tile) => tile !== null);

  return {
    main,
    split,
    rail,
    compactPin,
    tiles,
    hiddenParticipants,
    overflow: capacity.overflowTile,
    railSlots: capacity.slotCount,
    fixedRailCount: fixedCount,
    remoteRailCount: rail.filter((tile) => tile.kind === "remote").length,
  };
}

type PlacedStageTiles = NonNullable<ReturnType<typeof placeStageTiles>>;

export interface StageRects {
  main: StageRect;
  rail: StageRect[];
  overflow: StageRect | null;
  compactPin: StageRect | null;
}

function measureStage(size: StageSize, placed: PlacedStageTiles): StageRects {
  const { split, compactPin } = placed;
  const railTileCount = placed.rail.length + Number(placed.overflow);
  const hasRail = split.mode !== "main-only" && railTileCount > 0;
  const side = split.mode === "side";
  const main: StageRect = !hasRail
    ? { x: 0, y: 0, ...size }
    : side
      ? { x: 0, y: 0, width: size.width - STAGE_GAP - split.railSize, height: size.height }
      : { x: 0, y: 0, width: size.width, height: size.height - STAGE_GAP - split.railSize };
  const pinRect = compactPin
    ? {
        width: Math.min(COMPACT_PIN_MAX.width, main.width * COMPACT_PIN_RATIO.width),
        height: Math.min(COMPACT_PIN_MAX.height, main.height * COMPACT_PIN_RATIO.height),
      }
    : null;
  const rects: StageRects = {
    main,
    rail: [],
    overflow: null,
    compactPin: pinRect && { x: 0, y: main.height - pinRect.height, ...pinRect },
  };
  if (!hasRail) return rects;

  const run = railRun(size, split);
  const stackTileHeight = split.railSize - RAIL_STACK_PADDING;
  const tile: StageSize = side
    ? { width: split.railSize, height: run.tile }
    : {
        width: Math.max(
          run.tile,
          Math.min(
            Math.floor((run.length - STAGE_GAP * (railTileCount - 1)) / railTileCount),
            Math.floor(stackTileHeight * TILE_ASPECT),
          ),
        ),
        height: stackTileHeight,
      };
  const tileRect = (index: number): StageRect =>
    side
      ? { x: size.width - split.railSize, y: index * (tile.height + STAGE_GAP), ...tile }
      : { x: index * (tile.width + STAGE_GAP), y: size.height - split.railSize, ...tile };
  rects.rail = placed.rail.map((_tile, index) => tileRect(index));
  rects.overflow = placed.overflow ? tileRect(placed.rail.length) : null;
  return rects;
}

function stageSurfaces(placed: PlacedStageTiles, rects: StageRects, share: StageShare | null): StageSurface[] {
  const surface = (tile: MeetingStageTile, rect: StageRect): StageSurface => ({
    rect,
    kind: tile.kind === "presentation" ? "protected" : "camera",
  });
  return [
    share && placed.main.kind === "presentation"
      ? { kind: "share", rect: rects.main, share }
      : surface(placed.main, rects.main),
    ...placed.rail.map((tile, index) => surface(tile, rects.rail[index])),
    ...(rects.overflow ? [{ rect: rects.overflow, kind: "overflow" } satisfies StageSurface] : []),
    ...(rects.compactPin ? [{ rect: rects.compactPin, kind: "compact-pin" } satisfies StageSurface] : []),
  ];
}

function placeDetachedSelfView(
  form: StageOverlayForm,
  { size, selfView }: Pick<MeetingStageLayoutInput, "size" | "selfView">,
  surfaces: readonly StageSurface[],
): SelfViewPlacement {
  if (!isMeasured(size)) return { placement: form, corner: selfView.corner, rect: null };
  const overlay = placeStageOverlay({ bounds: size, surfaces, corner: selfView.corner, form });
  return overlay
    ? { placement: form, ...overlay }
    : { placement: "pill", ...placeCompactStageOverlay({ bounds: size, surfaces, corner: selfView.corner }) };
}

export function countStageCameras(input: MeetingStageLayoutInput) {
  const placed = placeStageTiles(input, input.selfView.mode === "tile");
  return placed ? remoteIds(placed.tiles).length : 0;
}

export function resolveMeetingStageLayout(input: MeetingStageLayoutInput) {
  const { size, selfView, spotlight, galleryOpen } = input;
  const docked = placeStageTiles(input, selfView.mode === "tile");
  if (!docked) return null;

  const settle = (placed: PlacedStageTiles, self: SelfViewPlacement) => {
    const hidden = placed.hiddenParticipants.map((participant) => participant.userId);
    const galleryShown = galleryOpen && placed.overflow;
    const hints: StageHints = {
      visibleRemoteIds: [...remoteIds(placed.tiles), ...(galleryShown ? hidden : [])],
      primaryIds: placed.tiles
        .filter((tile) => tile.kind !== "presentation" || tile === placed.main)
        .map(tileId),
      hiddenIds: galleryShown ? [] : hidden,
      presentation: {
        visible: placed.tiles.some((tile) => tile.kind === "presentation"),
        primary: placed.main.kind === "presentation",
      },
    };
    return {
      arrangement: "stage" as const,
      ...placed,
      rects: measureStage(size, placed),
      selfView: self,
      hints,
    };
  };
  const fixed = (placement: SelfViewPlacement["placement"]): SelfViewPlacement => ({
    placement,
    corner: selfView.corner,
    rect: null,
  });

  if (docked.main.kind === "local") return settle(docked, fixed("stage"));
  if (docked.tiles.some((tile) => tile.kind === "local")) return settle(docked, fixed("tile"));

  if (selfView.mode === "hidden") return settle(docked, fixed("none"));

  const surfaces = stageSurfaces(docked, measureStage(size, docked), input.share);
  if (selfView.mode === "minimized") {
    return settle(docked, placeDetachedSelfView("minimized", input, surfaces));
  }
  if (selfView.mode === "tile" && !spotlight) return settle(docked, fixed("none"));

  const floating = placeDetachedSelfView("floating", input, surfaces);
  if (floating.placement === "floating") return settle(docked, floating);
  const railed = placeStageTiles(input, true);
  const takesFreeSlot =
    railed !== null &&
    railed.tiles.some((tile) => tile.kind === "local") &&
    railed.overflow === docked.overflow &&
    railed.hiddenParticipants.length === docked.hiddenParticipants.length;
  return takesFreeSlot ? settle(railed, fixed("tile")) : settle(docked, floating);
}

export type MeetingStageLayout = NonNullable<ReturnType<typeof resolveMeetingStageLayout>>;

export interface TiledGridTile {
  id: string;
  rect: StageRect | null;
}

export interface TiledGridPlacement extends StagePlacement {
  arrangement: "grid";
}

export function resolveTiledGridPlacement({
  size,
  tiles,
  hiddenIds,
  galleryOpen,
  share,
  scrollTop = 0,
  selfView,
}: {
  size: StageSize;
  tiles: readonly TiledGridTile[];
  hiddenIds: readonly string[];
  galleryOpen: boolean;
  share: StageShare | null;
  scrollTop?: number;
  selfView: SelfViewRequest;
}): TiledGridPlacement {
  const ids = tiles.map((tile) => tile.id);
  const presenting = ids.includes(PRESENTATION_TILE_ID);
  const galleryShown = galleryOpen && hiddenIds.length > 0;
  const hints: StageHints = {
    visibleRemoteIds: [
      ...ids.filter((id) => id !== PRESENTATION_TILE_ID && id !== LOCAL_TILE_ID && id !== OVERFLOW_TILE_ID),
      ...(galleryShown ? hiddenIds : []),
    ],
    primaryIds: ids,
    hiddenIds: galleryShown ? [] : [...hiddenIds],
    presentation: { visible: presenting, primary: presenting },
  };
  if (ids.includes(LOCAL_TILE_ID) || selfView.mode === "tile" || selfView.mode === "hidden") {
    return {
      arrangement: "grid",
      selfView: {
        placement: ids.includes(LOCAL_TILE_ID) ? "tile" : "none",
        corner: selfView.corner,
        rect: null,
      },
      hints,
    };
  }
  const surfaces = tiles.flatMap(({ id, rect }): StageSurface[] => {
    if (!rect) return [];
    const visibleRect = { ...rect, y: rect.y - scrollTop };
    if (id === PRESENTATION_TILE_ID) {
      return [share ? { kind: "share", rect: visibleRect, share } : { kind: "protected", rect: visibleRect }];
    }
    return [{ kind: id === OVERFLOW_TILE_ID ? "overflow" : "camera", rect: visibleRect }];
  });
  const measured = isMeasured(size) && surfaces.length === tiles.length;
  return {
    arrangement: "grid",
    selfView: placeDetachedSelfView(
      selfView.mode,
      { size: measured ? size : { width: 0, height: 0 }, selfView },
      surfaces,
    ),
    hints,
  };
}

export function resolveContentStagePlacement({
  size,
  participants,
  railAllowed,
  railWindow,
}: {
  size: StageSize | null;
  participants: readonly Participant[];
  railAllowed: boolean;
  railWindow: { first: number; last: number } | null;
}) {
  const split: StageSplit = railAllowed
    ? chooseStageSplit(size, PARTICIPANT_RAIL)
    : { mode: "main-only", railSize: 0 };
  const railShown = split.mode !== "main-only";
  const rail: CameraTile[] = railShown
    ? [{ kind: "local" }, ...participants.map((participant) => ({ kind: "remote" as const, participant }))]
    : [];
  const inView = rail.filter(
    (_tile, index) => !railWindow || (index >= railWindow.first && index <= railWindow.last),
  );
  const visibleRemoteIds = remoteIds(inView);
  return {
    arrangement: "content" as const,
    split,
    rail,
    selfView: {
      placement: railShown ? "tile" : "none",
      corner: DEFAULT_MEET_VIEW_SETTINGS.selfViewCorner,
      rect: null,
    } satisfies SelfViewPlacement,
    hints: {
      visibleRemoteIds,
      primaryIds: inView.map(tileId),
      hiddenIds: participants
        .map((participant) => participant.userId)
        .filter((id) => !visibleRemoteIds.includes(id)),
      presentation: { visible: false, primary: false },
    } satisfies StageHints,
  };
}

export type ContentStagePlacement = ReturnType<typeof resolveContentStagePlacement>;
