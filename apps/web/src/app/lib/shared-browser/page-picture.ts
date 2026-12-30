import type { SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import type { SharedBrowserLink } from "./page-link";
import type { PainterNews, PainterOrder } from "./painter-messages";

const KEEP_WATCHING_HIDDEN_MS = 15_000;

export type PagePictureOptions = {
  frame: HTMLElement;
  link: SharedBrowserLink;
  assetsUrl: string;
  rendererSha256: string;
  onSize: (size: SharedBrowserPageSize) => void;
  onFailed: () => void;
};

const openPainter = () =>
  new Worker(new URL("../../workers/shared-browser-painter-worker.ts", import.meta.url), {
    type: "module",
    name: "conclave-shared-browser",
  });

export const showPagePicture = ({
  frame,
  link,
  assetsUrl,
  rendererSha256,
  onSize,
  onFailed,
}: PagePictureOptions): (() => void) => {
  const canvas = document.createElement("canvas");
  canvas.className = "h-full w-full object-contain";
  canvas.setAttribute("aria-hidden", "true");
  frame.append(canvas);

  const painter = openPainter();
  const order = (message: PainterOrder, transfer: Transferable[]) => painter.postMessage(message, transfer);
  const waiting = new Map<number, (isDrawn: boolean) => void>();
  let lastFrame = 0;
  let stopWatching: (() => void) | null = null;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;

  const watch = () => {
    stopWatching ??= link.watch((message, onDrawn) => {
      const id = (lastFrame += 1);
      waiting.set(id, onDrawn);
      order({ type: "frame", id, message }, [message]);
    });
  };
  const rest = () => {
    stopWatching?.();
    stopWatching = null;
    waiting.clear();
  };
  const followVisibility = () => {
    clearTimeout(hiddenTimer);
    if (document.visibilityState === "hidden") hiddenTimer = setTimeout(rest, KEEP_WATCHING_HIDDEN_MS);
    else watch();
  };
  const stop = () => {
    clearTimeout(hiddenTimer);
    document.removeEventListener("visibilitychange", followVisibility);
    rest();
    painter.terminate();
  };
  const fail = () => {
    stop();
    onFailed();
  };

  painter.onerror = fail;
  painter.onmessage = ({ data: news }: MessageEvent<PainterNews>) => {
    switch (news.type) {
      case "drawn":
        waiting.get(news.id)?.(news.isDrawn);
        waiting.delete(news.id);
        return;
      case "size":
        onSize({ width: news.width, height: news.height });
        return;
      case "failed":
        fail();
    }
  };

  const surface = canvas.transferControlToOffscreen();
  order({ type: "start", canvas: surface, assetsUrl, rendererSha256 }, [surface]);
  document.addEventListener("visibilitychange", followVisibility);
  followVisibility();

  return () => {
    stop();
    canvas.remove();
  };
};
