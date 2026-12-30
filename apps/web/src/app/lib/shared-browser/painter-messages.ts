export type PainterOrder =
  | { type: "start"; canvas: OffscreenCanvas; assetsUrl: string; rendererSha256: string }
  | { type: "frame"; id: number; message: ArrayBuffer };

export type PainterNews =
  | { type: "drawn"; id: number; isDrawn: boolean }
  | { type: "size"; width: number; height: number }
  | { type: "failed" };
