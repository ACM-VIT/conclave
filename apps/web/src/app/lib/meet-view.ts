import { chooseStageMode } from "@conclave/meeting-core";

export type MeetViewMode = "auto" | "tiled" | "spotlight" | "sidebar";
export type MeetSelfViewMode = "auto" | "tile" | "floating" | "minimized";
export type MeetSelfViewCorner =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export interface MeetViewSettings {
  mode: MeetViewMode;
  maxTiles: number;
  hideTilesWithoutVideo: boolean;
  dataSaverMode: boolean;
  audioOnlyMode: boolean;
  selfViewMode: MeetSelfViewMode;
  selfViewCorner: MeetSelfViewCorner;
  pinnedTileId: string | null;
}

export const PRESENTATION_TILE_ID = "__presentation__";
export const SELF_TILE_ID = "__local__";

export const MEET_VIEW_MIN_TILES = 2;
export const MEET_VIEW_MAX_TILES = 49;

export const DEFAULT_MEET_VIEW_SETTINGS: MeetViewSettings = {
  mode: "auto",
  maxTiles: 16,
  hideTilesWithoutVideo: false,
  dataSaverMode: false,
  audioOnlyMode: false,
  selfViewMode: "auto",
  selfViewCorner: "bottom-right",
  pinnedTileId: null,
};

const MEET_VIEW_MODES = new Set<MeetViewMode>([
  "auto",
  "tiled",
  "spotlight",
  "sidebar",
]);
const MEET_SELF_VIEW_MODES = new Set<MeetSelfViewMode>([
  "auto",
  "tile",
  "floating",
  "minimized",
]);
const MEET_SELF_VIEW_CORNERS = new Set<MeetSelfViewCorner>([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
]);

const isMeetViewMode = (value: unknown): value is MeetViewMode =>
  typeof value === "string" && MEET_VIEW_MODES.has(value as MeetViewMode);

const isMeetSelfViewMode = (value: unknown): value is MeetSelfViewMode =>
  typeof value === "string" &&
  MEET_SELF_VIEW_MODES.has(value as MeetSelfViewMode);

const isMeetSelfViewCorner = (value: unknown): value is MeetSelfViewCorner =>
  typeof value === "string" &&
  MEET_SELF_VIEW_CORNERS.has(value as MeetSelfViewCorner);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const clampMeetViewTiles = (value: number) => {
  const numericValue = Number.isFinite(value)
    ? value
    : DEFAULT_MEET_VIEW_SETTINGS.maxTiles;
  return Math.min(
    Math.max(Math.round(numericValue), MEET_VIEW_MIN_TILES),
    MEET_VIEW_MAX_TILES,
  );
};

const MEET_VIEW_STORAGE_KEY = "conclave:meet-view";

export const readStoredMeetViewSettings = (): MeetViewSettings => {
  if (typeof window === "undefined") return DEFAULT_MEET_VIEW_SETTINGS;
  try {
    const storedValue = window.localStorage.getItem(MEET_VIEW_STORAGE_KEY);
    if (!storedValue) return DEFAULT_MEET_VIEW_SETTINGS;
    return normalizeMeetViewSettings(JSON.parse(storedValue));
  } catch {
    return DEFAULT_MEET_VIEW_SETTINGS;
  }
};

export const writeStoredMeetViewSettings = (settings: MeetViewSettings) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      MEET_VIEW_STORAGE_KEY,
      JSON.stringify(normalizeMeetViewSettings(settings)),
    );
  } catch {}
};

export function normalizeMeetViewSettings(value: unknown): MeetViewSettings {
  if (!isRecord(value)) return DEFAULT_MEET_VIEW_SETTINGS;

  return {
    mode: isMeetViewMode(value.mode)
      ? value.mode
      : DEFAULT_MEET_VIEW_SETTINGS.mode,
    maxTiles:
      typeof value.maxTiles === "number"
        ? clampMeetViewTiles(value.maxTiles)
        : DEFAULT_MEET_VIEW_SETTINGS.maxTiles,
    hideTilesWithoutVideo:
      typeof value.hideTilesWithoutVideo === "boolean"
        ? value.hideTilesWithoutVideo
        : DEFAULT_MEET_VIEW_SETTINGS.hideTilesWithoutVideo,
    dataSaverMode:
      typeof value.dataSaverMode === "boolean"
        ? value.dataSaverMode
        : DEFAULT_MEET_VIEW_SETTINGS.dataSaverMode,
    audioOnlyMode: DEFAULT_MEET_VIEW_SETTINGS.audioOnlyMode,
    selfViewMode: isMeetSelfViewMode(value.selfViewMode)
      ? value.selfViewMode
      : DEFAULT_MEET_VIEW_SETTINGS.selfViewMode,
    selfViewCorner: isMeetSelfViewCorner(value.selfViewCorner)
      ? value.selfViewCorner
      : DEFAULT_MEET_VIEW_SETTINGS.selfViewCorner,
    pinnedTileId: DEFAULT_MEET_VIEW_SETTINGS.pinnedTileId,
  };
}

export const chooseMeetViewMode = (
  settings: MeetViewSettings,
  mode: MeetViewMode,
): MeetViewSettings => {
  const keepsPin =
    mode === "spotlight" ||
    (mode === "sidebar" && settings.pinnedTileId !== PRESENTATION_TILE_ID);
  return { ...settings, mode, pinnedTileId: keepsPin ? settings.pinnedTileId : null };
};

export const toggleMeetViewPin = (
  settings: MeetViewSettings,
  tileId: string,
): MeetViewSettings => ({
  ...settings,
  pinnedTileId: settings.pinnedTileId === tileId ? null : tileId,
});

export const resolveMeetViewMode = (
  { mode, pinnedTileId }: Pick<MeetViewSettings, "mode" | "pinnedTileId">,
  { count, presenting }: { count: number; presenting: boolean },
): MeetViewMode => {
  if (pinnedTileId === PRESENTATION_TILE_ID) return "spotlight";
  if (pinnedTileId) return mode === "spotlight" && !presenting ? "spotlight" : "sidebar";
  return mode === "auto" ? chooseStageMode({ count, presenting }) : mode;
};
