import type { Box } from "./page-geometry";
import type { SceneArea } from "./scene-area";

export type PictureRoom = { width: number; height: number };

export type PainterOrder =
  | { type: "start"; canvas: OffscreenCanvas; assetsUrl: string; rendererSha256: string }
  | { type: "look"; room: PictureRoom; closeUp: SceneArea | null }
  | { type: "frame"; id: number; message: ArrayBuffer };

export type PainterNews =
  | { type: "drawn"; id: number; isDrawn: boolean }
  | { type: "size"; width: number; height: number }
  | { type: "closeUp"; closeUp: { area: Box; picture: ImageBitmap } | null }
  | { type: "lost" }
  | { type: "failed" };
