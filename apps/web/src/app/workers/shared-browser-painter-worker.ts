import type { PainterNews, PainterOrder } from "../lib/shared-browser/painter-messages";
import type { Picture } from "../lib/shared-browser/scene-renderer";
import { ScenePainter } from "../lib/shared-browser/scene-painter";

const tell = (news: PainterNews) => self.postMessage(news);

const showOn = (canvas: OffscreenCanvas) => {
  const context = canvas.getContext("2d", { alpha: false });
  let isSized = false;
  return ({ width, height, pixels }: Picture) => {
    if (!isSized || canvas.width !== width || canvas.height !== height) {
      isSized = true;
      canvas.width = width;
      canvas.height = height;
      tell({ type: "size", width, height });
    }
    context?.putImageData(new ImageData(pixels, width, height), 0, 0);
  };
};

let painter: ScenePainter | null = null;

self.onmessage = async ({ data: order }: MessageEvent<PainterOrder>) => {
  if (order.type === "start") {
    painter = new ScenePainter(order.assetsUrl, order.rendererSha256, showOn(order.canvas));
    return;
  }
  try {
    const isDrawn = (await painter?.paint(new Uint8Array(order.message))) ?? false;
    tell({ type: "drawn", id: order.id, isDrawn });
  } catch {
    tell({ type: "failed" });
  }
};
