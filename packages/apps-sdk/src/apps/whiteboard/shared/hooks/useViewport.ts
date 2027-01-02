import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";

type Viewport = {
  translateX: number;
  translateY: number;
  scale: number;
};

const MIN_SCALE = 0.1;
const MAX_SCALE = 5;
const LAYOUT_SETTLES_MS = 60;

export type ViewportControls = {
  viewport: Viewport;
  screenToCanvas: (screenX: number, screenY: number) => { x: number; y: number };
  panBy: (dx: number, dy: number) => void;
  zoomAt: (screenX: number, screenY: number, factor: number) => void;
  resetViewport: () => void;
  fitBounds: (
    bounds: { x: number; y: number; width: number; height: number },
    size: { width: number; height: number }
  ) => void;
  panStartRef: MutableRefObject<{ x: number; y: number; tx: number; ty: number } | null>;
};

const DEFAULT_VIEWPORT: Viewport = { translateX: 0, translateY: 0, scale: 1 };

type BoardView = { atFullWidth: Viewport; fullWidth: number; width: number };

const scaled = (viewport: Viewport, factor: number): Viewport => ({
  translateX: viewport.translateX * factor,
  translateY: viewport.translateY * factor,
  scale: viewport.scale * factor,
});

const shrinkOf = ({ fullWidth, width }: BoardView): number => (width > 0 ? width / fullWidth : 1);

export function useViewport(boardRef?: RefObject<HTMLElement | null>): ViewportControls {
  const [view, setView] = useState<BoardView>({ atFullWidth: DEFAULT_VIEWPORT, fullWidth: 0, width: 0 });
  const viewport = useMemo(() => scaled(view.atFullWidth, shrinkOf(view)), [view]);

  useEffect(() => {
    const board = boardRef?.current;
    if (!board) return;
    let settling: ReturnType<typeof setTimeout> | undefined;
    const pointersDown = new Set<number>();
    const followWidth = () => {
      clearTimeout(settling);
      settling = setTimeout(() => {
        const width = board.clientWidth;
        if (width === 0 || pointersDown.size > 0) return;
        setView((prev) => ({ ...prev, width, fullWidth: Math.max(prev.fullWidth, width) }));
      }, LAYOUT_SETTLES_MS);
    };
    const hold = ({ pointerId }: PointerEvent) => pointersDown.add(pointerId);
    const release = ({ pointerId }: PointerEvent) => {
      if (pointersDown.delete(pointerId)) followWidth();
    };
    const observer = new ResizeObserver(followWidth);
    observer.observe(board);
    board.addEventListener("pointerdown", hold);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      clearTimeout(settling);
      observer.disconnect();
      board.removeEventListener("pointerdown", hold);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [boardRef]);

  const setViewport = useCallback((change: (shown: Viewport, shrink: number) => Viewport) => {
    setView((prev) => {
      const shrink = shrinkOf(prev);
      return { ...prev, atFullWidth: scaled(change(scaled(prev.atFullWidth, shrink), shrink), 1 / shrink) };
    });
  }, []);

  const startViewAt = useCallback((atFullWidth: Viewport) => {
    setView((prev) => ({ ...prev, atFullWidth, fullWidth: prev.width }));
  }, []);

  const panStartRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const screenToCanvas = useCallback(
    (screenX: number, screenY: number) => ({
      x: (screenX - viewport.translateX) / viewport.scale,
      y: (screenY - viewport.translateY) / viewport.scale,
    }),
    [viewport]
  );

  const panBy = useCallback((dx: number, dy: number) => {
    setViewport((prev) => ({
      ...prev,
      translateX: prev.translateX + dx,
      translateY: prev.translateY + dy,
    }));
  }, [setViewport]);

  const zoomAt = useCallback((screenX: number, screenY: number, factor: number) => {
    setViewport((prev, shrink) => {
      const nextScale = Math.min(MAX_SCALE * shrink, Math.max(MIN_SCALE, prev.scale * factor));
      if (nextScale === prev.scale) return prev;
      const translateX = screenX - (screenX - prev.translateX) * (nextScale / prev.scale);
      const translateY = screenY - (screenY - prev.translateY) * (nextScale / prev.scale);
      return { translateX, translateY, scale: nextScale };
    });
  }, [setViewport]);

  const resetViewport = useCallback(() => {
    startViewAt(DEFAULT_VIEWPORT);
  }, [startViewAt]);

  const fitBounds = useCallback(
    (
      bounds: { x: number; y: number; width: number; height: number },
      size: { width: number; height: number }
    ) => {
      if (size.width <= 0 || size.height <= 0) return;
      const padding = 48;
      const availableWidth = Math.max(1, size.width - padding * 2);
      const availableHeight = Math.max(1, size.height - padding * 2);
      const rawScale = Math.min(
        availableWidth / Math.max(1, bounds.width),
        availableHeight / Math.max(1, bounds.height)
      );
      const scale = Math.min(1, Math.max(MIN_SCALE, rawScale));
      const centerX = bounds.x + bounds.width / 2;
      const centerY = bounds.y + bounds.height / 2;
      startViewAt({
        scale,
        translateX: size.width / 2 - centerX * scale,
        translateY: size.height / 2 - centerY * scale,
      });
    },
    [startViewAt]
  );

  return { viewport, screenToCanvas, panBy, zoomAt, resetViewport, fitBounds, panStartRef };
}
