import type { SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";

export type Box = { left: number; top: number; width: number; height: number };
export type Point = { x: number; y: number };

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

export const fitPage = (stage: Box, page: SharedBrowserPageSize): Box & { scale: number } => {
  const scale = Math.min(stage.width / page.width, stage.height / page.height);
  const width = page.width * scale;
  const height = page.height * scale;
  return {
    left: stage.left + (stage.width - width) / 2,
    top: stage.top + (stage.height - height) / 2,
    width,
    height,
    scale,
  };
};

export const isOnPage = (point: Point, shown: Box): boolean =>
  point.x >= shown.left &&
  point.x <= shown.left + shown.width &&
  point.y >= shown.top &&
  point.y <= shown.top + shown.height;

export const pagePoint = (
  point: Point,
  shown: Box & { scale: number },
  page: SharedBrowserPageSize,
): Point => ({
  x: Math.round(clamp((point.x - shown.left) / shown.scale, page.width - 1)),
  y: Math.round(clamp((point.y - shown.top) / shown.scale, page.height - 1)),
});
