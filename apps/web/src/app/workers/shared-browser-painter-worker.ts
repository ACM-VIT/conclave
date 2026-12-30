import type { PainterNews, PainterOrder } from "../lib/shared-browser/painter-messages";
import type { Picture } from "../lib/shared-browser/scene-renderer";
import { ScenePainter, type PictureFrame } from "../lib/shared-browser/scene-painter";

const tell = (news: PainterNews, transfer: Transferable[] = []) => self.postMessage(news, { transfer });

const paintOn = (canvas: OffscreenCanvas) => {
  const context = canvas.getContext("2d", { alpha: false });
  return ({ width, height, pixels }: Picture) => {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context?.putImageData(new ImageData(pixels, width, height), 0, 0);
  };
};

const frameOn = (canvas: OffscreenCanvas): PictureFrame => {
  const paintPage = paintOn(canvas);
  const closeUp = new OffscreenCanvas(1, 1);
  const paintCloseUp = paintOn(closeUp);
  let toldSize = "";
  let hasCloseUp = false;
  return {
    showPage: (picture, { width, height }) => {
      paintPage(picture);
      const size = `${width}x${height}`;
      if (size === toldSize) return;
      toldSize = size;
      tell({ type: "size", width, height });
    },
    showCloseUp: (drawn, area) => {
      paintCloseUp(drawn);
      const picture = closeUp.transferToImageBitmap();
      hasCloseUp = true;
      tell({ type: "closeUp", closeUp: { area, picture } }, [picture]);
    },
    hideCloseUp: () => {
      if (hasCloseUp) tell({ type: "closeUp", closeUp: null });
      hasCloseUp = false;
    },
    lost: () => tell({ type: "lost" }),
  };
};

let painter: ScenePainter | null = null;

self.onmessage = async ({ data: order }: MessageEvent<PainterOrder>) => {
  switch (order.type) {
    case "start":
      painter = new ScenePainter(order.assetsUrl, order.rendererSha256, frameOn(order.canvas));
      return;
    case "look":
      painter?.lookAt(order);
      return;
    case "frame":
      try {
        const isDrawn = (await painter?.paint(new Uint8Array(order.message))) ?? false;
        tell({ type: "drawn", id: order.id, isDrawn });
      } catch {
        tell({ type: "failed" });
      }
  }
};
