import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { buildRenderList } from "../../core/exports/renderList";
import type { ToolKind, ToolSettings } from "../../core/tools/engine";
import { ToolEngine } from "../../core/tools/engine";
import { getPageElements, removeElement, updateElement } from "../../core/doc/index";
import { useWhiteboardElements } from "../../shared/hooks/useWhiteboardElements";
import { renderCanvas } from "../renderer/renderCanvas";
import type { AppUser } from "../../../../sdk/types/index";
import { getColorForUser } from "../../core/presence/colors";
import type { ArrowElement, StickyElement, TextElement, WhiteboardElement } from "../../core/model/types";
import { getBoundsForElement, hitTestElement, type Bounds } from "../../core/model/geometry";
import {
  anchorResizedElement,
  getFrameResizePoint,
  getResizedBounds,
  startResizeFrame,
  type ResizeFrame,
  type ResizeHandle,
} from "../../core/tools/resizeGeometry";
import {
  getArrowEnds,
  isArrow,
  isAttachedArrow,
  moveArrowEnd,
  type ArrowEnd,
} from "../../core/tools/arrowSnap";

export type WhiteboardCanvasProps = {
  doc: Y.Doc;
  awareness: Awareness;
  pageId: string;
  tool: ToolKind;
  settings: ToolSettings;
  locked: boolean;
  user?: AppUser;
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
  onToolChange?: (tool: ToolKind) => void;
  stressTestRequestId?: number | null;
  onStressTestComplete?: (result: WhiteboardStressResult) => void;
  viewport: { translateX: number; translateY: number; scale: number };
  onPanStart?: (screenX: number, screenY: number) => void;
  onPanMove?: (screenX: number, screenY: number) => void;
  onPanEnd?: () => void;
  onWheel?: (event: React.WheelEvent<HTMLCanvasElement>) => void;
  undoManager?: Y.UndoManager | null;
};

export type WhiteboardStressResult = {
  durationMs: number;
  strokeCount: number;
  frameCount: number;
  queuedMoveEvents: number;
};

const useResizeObserver = (ref: React.RefObject<HTMLDivElement | null>, onResize: () => void) => {
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(() => onResize());
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, onResize]);
};

type EditableElement = TextElement | StickyElement;

const isEditableElement = (element: WhiteboardElement): element is EditableElement =>
  element.type === "text" || element.type === "sticky";

const FONT_STACK = 'Virgil, "Segoe Print", "Comic Sans MS", "Marker Felt", cursive';
const STICKY_TEXT_INSET = 8;
const MOVE_WRITE_INTERVAL_MS = 16;
const RESIZE_HANDLE_HIT_RADIUS = 8;
const ROTATE_HANDLE_OFFSET = 26;
const ROTATE_HANDLE_HIT_RADIUS = 10;
const ROTATION_EPSILON = 0.0001;
const SELECTION_COLOR = "#F95F4A";
const SELECTION_PADDING = 4;
const SELECTION_BORDER = 1.5;
const HANDLE_SIZE = 7;
const ERASER_HIT_RADIUS = 12;

const LASER_TTL_MS = 1000;
const LASER_MAX_POINTS = 48;
const LASER_GAP_RESET_MS = 300;
const LASER_STILL_HEAD_RESTAMP_MS = 250;

type LaserPoint = { x: number; y: number; t: number };
type LaserTrail = { points: LaserPoint[]; color: string };

const parseLaserField = (value: unknown, receivedAt: number): LaserPoint[] | null => {
  const record = value as { pts?: unknown } | null;
  if (!record || !Array.isArray(record.pts)) return null;
  const points: LaserPoint[] = [];
  const rawPoints: readonly unknown[] = record.pts;
  for (const entry of rawPoints) {
    if (!Array.isArray(entry) || entry.length < 3) continue;
    const tuple: readonly unknown[] = entry;
    const [x, y, age] = tuple;
    if (typeof x !== "number" || typeof y !== "number" || typeof age !== "number") continue;
    points.push({ x, y, t: receivedAt - age });
  }
  return points.length > 0 ? points : null;
};

const measureTextBounds = (text: string, fontSize: number) => {
  const lines = text.split("\n");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const fallbackLongest = lines.reduce(
    (max, line) => Math.max(max, line.length * fontSize * 0.62),
    0
  );
  const longestLineWidth = context
    ? (() => {
        context.font = `${fontSize}px ${FONT_STACK}`;
        return lines.reduce((max, line) => {
          const value = line.length > 0 ? line : " ";
          return Math.max(max, context.measureText(value).width);
        }, 0);
      })()
    : fallbackLongest;

  const lineHeight = fontSize * 1.25;
  return {
    width: Math.max(40, Math.ceil(longestLineWidth)),
    height: Math.max(Math.ceil(fontSize * 1.4), Math.ceil(lines.length * lineHeight)),
  };
};

const getStickyTextHeight = (element: StickyElement) => {
  const lines = element.text.split("\n");
  return Math.max(element.fontSize * 1.3, lines.length * element.fontSize * 1.3);
};

const getStickyViewportHeight = (element: StickyElement) => {
  return Math.max(0, element.height - STICKY_TEXT_INSET * 2);
};

const getMaxStickyScroll = (element: StickyElement) => {
  return Math.max(0, Math.ceil(getStickyTextHeight(element) - getStickyViewportHeight(element)));
};

type ResizableElement = Extract<
  WhiteboardElement,
  { type: "shape" | "sticky" | "image" | "text" | "stroke" }
>;
type RotatableElement = Extract<
  WhiteboardElement,
  { type: "shape" | "sticky" | "image" | "text" | "stroke" }
>;

type ResizeSession = ResizeFrame & {
  elementId: string;
  startElement: ResizableElement;
};

type RotateSession = {
  elementId: string;
  center: { x: number; y: number };
  startPointerAngle: number;
  startRotation: number;
  startElement: RotatableElement;
};

type ArrowEndSession = { elementId: string; end: ArrowEnd };

const isResizableElement = (
  element: WhiteboardElement | null
): element is ResizableElement =>
  Boolean(
    element &&
      !isArrow(element) &&
      (element.type === "shape" ||
        element.type === "sticky" ||
        element.type === "image" ||
        element.type === "text" ||
        element.type === "stroke")
  );

const isRotatableElement = (
  element: WhiteboardElement | null
): element is RotatableElement =>
  Boolean(
    element &&
      !isAttachedArrow(element) &&
      (element.type === "shape" ||
        element.type === "sticky" ||
        element.type === "image" ||
        element.type === "text" ||
        element.type === "stroke")
  );

const normalizeRotation = (rotation: number) => Math.atan2(Math.sin(rotation), Math.cos(rotation));

const getElementRotation = (element: WhiteboardElement | null) => {
  if (!element || !("rotation" in element)) return 0;
  return element.rotation ?? 0;
};

const getRotatedBounds = (bounds: Bounds, rotation: number): Bounds => {
  if (Math.abs(rotation) < ROTATION_EPSILON) return bounds;
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const corners = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x, y: bounds.y + bounds.height },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  ].map((corner) => {
    const dx = corner.x - centerX;
    const dy = corner.y - centerY;
    return {
      x: centerX + dx * Math.cos(rotation) - dy * Math.sin(rotation),
      y: centerY + dx * Math.sin(rotation) + dy * Math.cos(rotation),
    };
  });
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
};

const getSelectionBoundsForElement = (element: WhiteboardElement): Bounds => {
  const bounds = getBoundsForElement(element);
  if (!isRotatableElement(element)) return bounds;
  return getRotatedBounds(bounds, getElementRotation(element));
};

const getRotateHandlePoint = (bounds: Bounds) => ({
  x: bounds.x + bounds.width / 2,
  y: bounds.y - ROTATE_HANDLE_OFFSET,
});

const isPointOnRotateHandle = (bounds: Bounds, point: { x: number; y: number }) => {
  const handle = getRotateHandlePoint(bounds);
  return Math.hypot(point.x - handle.x, point.y - handle.y) <= ROTATE_HANDLE_HIT_RADIUS;
};

const getResizeHandleAtPoint = (
  bounds: Bounds,
  point: { x: number; y: number }
): ResizeHandle | null => {
  const corners: Array<{ handle: ResizeHandle; x: number; y: number }> = [
    { handle: "nw", x: bounds.x, y: bounds.y },
    { handle: "ne", x: bounds.x + bounds.width, y: bounds.y },
    { handle: "sw", x: bounds.x, y: bounds.y + bounds.height },
    { handle: "se", x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  ];
  for (const corner of corners) {
    if (
      Math.abs(point.x - corner.x) <= RESIZE_HANDLE_HIT_RADIUS &&
      Math.abs(point.y - corner.y) <= RESIZE_HANDLE_HIT_RADIUS
    ) {
      return corner.handle;
    }
  }
  return null;
};

const getArrowEndAtPoint = (
  arrow: ArrowElement,
  point: { x: number; y: number }
): ArrowEnd | null => {
  const ends = getArrowEnds(arrow);
  const distanceTo = (end: ArrowEnd) => Math.hypot(point.x - ends[end].x, point.y - ends[end].y);
  const nearest = distanceTo("start") < distanceTo("end") ? "start" : "end";
  return distanceTo(nearest) <= RESIZE_HANDLE_HIT_RADIUS ? nearest : null;
};

const getResizeMinimums = (element: ResizeSession["startElement"]) => {
  if (element.type === "text") {
    return { minWidth: 24, minHeight: Math.max(12, Math.round(element.fontSize * 0.8)) };
  }
  if (element.type === "stroke") {
    return { minWidth: 8, minHeight: 8 };
  }
  if (element.type === "sticky") {
    return { minWidth: 60, minHeight: 40 };
  }
  if (element.type === "image") {
    return { minWidth: 16, minHeight: 16 };
  }
  if (element.type === "shape" && element.shape === "line") {
    return { minWidth: 8, minHeight: 8 };
  }
  return { minWidth: 12, minHeight: 12 };
};

const applyResizedBounds = (
  element: ResizeSession["startElement"],
  startBounds: Bounds,
  bounds: Bounds
): ResizeSession["startElement"] => {
  if (element.type === "shape") {
    const widthDirection = element.width === 0 ? 1 : Math.sign(element.width);
    const heightDirection = element.height === 0 ? 1 : Math.sign(element.height);
    return {
      ...element,
      x: widthDirection >= 0 ? bounds.x : bounds.x + bounds.width,
      y: heightDirection >= 0 ? bounds.y : bounds.y + bounds.height,
      width: bounds.width * widthDirection,
      height: bounds.height * heightDirection,
    };
  }

  if (element.type === "text") {
    const widthScale = startBounds.width > 0 ? bounds.width / startBounds.width : 1;
    const heightScale = startBounds.height > 0 ? bounds.height / startBounds.height : 1;
    const fontScale = Math.max(0.2, (widthScale + heightScale) / 2);
    const nextFontSize = Math.max(8, Math.round(element.fontSize * fontScale));
    const measured = measureTextBounds(element.text.length > 0 ? element.text : " ", nextFontSize);
    return {
      ...element,
      x: bounds.x,
      y: bounds.y,
      fontSize: nextFontSize,
      width: measured.width,
      height: measured.height,
    };
  }

  if (element.type === "stroke") {
    const sourceWidth = startBounds.width;
    const sourceHeight = startBounds.height;
    return {
      ...element,
      points: element.points.map((point) => {
        const normalizedX =
          sourceWidth > 0 ? (point.x - startBounds.x) / sourceWidth : 0.5;
        const normalizedY =
          sourceHeight > 0 ? (point.y - startBounds.y) / sourceHeight : 0.5;
        return {
          ...point,
          x: bounds.x + normalizedX * bounds.width,
          y: bounds.y + normalizedY * bounds.height,
        };
      }),
    };
  }

  return {
    ...element,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  };
};

export function WhiteboardCanvas({
  doc,
  awareness,
  pageId,
  tool,
  settings,
  locked,
  user,
  canvasRef,
  onToolChange,
  stressTestRequestId,
  onStressTestComplete,
  viewport,
  onPanStart,
  onPanMove,
  onPanEnd,
  onWheel: onViewportWheel,
  undoManager,
}: WhiteboardCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const internalCanvasRef = useRef<HTMLCanvasElement>(null);
  const resolvedCanvasRef = canvasRef ?? internalCanvasRef;
  const engineRef = useRef<ToolEngine | null>(null);
  const cursorRafRef = useRef<number | null>(null);
  const lastMoveWriteRef = useRef(0);
  const pendingMoveRef = useRef<{ x: number; y: number; pressure?: number } | null>(null);
  const renderFrameRef = useRef<number | null>(null);
  const renderQueuedRef = useRef(false);
  const drawRef = useRef<() => void>(() => {});
  const stressRunningRef = useRef(false);
  const lastStressRequestRef = useRef<number | null>(null);
  const canvasMetricsRef = useRef<{ pixelWidth: number; pixelHeight: number; scale: number } | null>(
    null
  );
  const elements = useWhiteboardElements(doc, pageId);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const latestCursorRef = useRef<{ x: number; y: number } | null>(null);
  const resizeSessionRef = useRef<ResizeSession | null>(null);
  const rotateSessionRef = useRef<RotateSession | null>(null);
  const arrowEndSessionRef = useRef<ArrowEndSession | null>(null);
  const textEditorRef = useRef<HTMLTextAreaElement>(null);
  const deferredTaskTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(
    new Set()
  );
  const [imageVersion, setImageVersion] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingElementId, setEditingElementId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [stickyScrollOffsets, setStickyScrollOffsets] = useState<Record<string, number>>({});
  const laserOverlayRef = useRef<HTMLCanvasElement>(null);
  const laserTrailsRef = useRef<Map<number | "self", LaserTrail>>(new Map());
  const laserFrameRef = useRef<number | null>(null);
  const laserSyncRafRef = useRef<number | null>(null);
  const laserPointerIdRef = useRef<number | null>(null);
  const syncOwnLaserRef = useRef<() => void>(() => {});
  const eraserRingRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef(viewport);

  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  const paintLaserFrame = useCallback(() => {
    laserFrameRef.current = null;
    const overlay = laserOverlayRef.current;
    const container = containerRef.current;
    if (!overlay || !container) return;

    const now = Date.now();
    const trails = laserTrailsRef.current;
    const ownTrail = trails.get("self");
    if (laserPointerIdRef.current !== null && ownTrail) {
      const head = ownTrail.points[ownTrail.points.length - 1];
      if (head && now - head.t >= LASER_STILL_HEAD_RESTAMP_MS) {
        ownTrail.points.push({ x: head.x, y: head.y, t: now });
        if (ownTrail.points.length > LASER_MAX_POINTS) {
          ownTrail.points.splice(0, ownTrail.points.length - LASER_MAX_POINTS);
        }
        syncOwnLaserRef.current();
      }
    }
    for (const [key, trail] of trails) {
      trail.points = trail.points.filter((point) => now - point.t < LASER_TTL_MS);
      if (trail.points.length === 0) {
        trails.delete(key);
        if (key === "self") {
          awareness.setLocalStateField("laser", null);
        }
      }
    }

    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
    const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
    if (overlay.width !== pixelWidth || overlay.height !== pixelHeight) {
      overlay.width = pixelWidth;
      overlay.height = pixelHeight;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
    }
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (trails.size === 0) return;

    const vp = viewportRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(vp.translateX, vp.translateY);
    ctx.scale(vp.scale, vp.scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const trail of trails.values()) {
      const points = trail.points;
      for (let i = 1; i < points.length; i += 1) {
        const from = points[i - 1];
        const to = points[i];
        const life = 1 - (now - to.t) / LASER_TTL_MS;
        if (life <= 0) continue;
        ctx.strokeStyle = trail.color;
        ctx.globalAlpha = Math.min(0.9, life);
        ctx.lineWidth = (1 + 2.6 * life) / vp.scale;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
      }
      const head = points[points.length - 1];
      if (head) {
        const life = 1 - (now - head.t) / LASER_TTL_MS;
        if (life > 0) {
          ctx.globalAlpha = Math.min(1, life + 0.1);
          ctx.fillStyle = trail.color;
          ctx.beginPath();
          ctx.arc(head.x, head.y, 3.4 / vp.scale, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;

    if (trails.size > 0 && laserFrameRef.current === null) {
      laserFrameRef.current = requestAnimationFrame(paintLaserFrame);
    }
  }, [awareness]);

  const kickLaserLoop = useCallback(() => {
    if (laserFrameRef.current !== null) return;
    laserFrameRef.current = requestAnimationFrame(paintLaserFrame);
  }, [paintLaserFrame]);

  const syncOwnLaser = useCallback(() => {
    if (laserSyncRafRef.current !== null) return;
    laserSyncRafRef.current = requestAnimationFrame(() => {
      laserSyncRafRef.current = null;
      const trail = laserTrailsRef.current.get("self");
      if (!trail || trail.points.length === 0) return;
      const now = Date.now();
      awareness.setLocalStateField("laser", {
        pts: trail.points.map((point) => [point.x, point.y, now - point.t]),
      });
    });
  }, [awareness]);

  useEffect(() => {
    syncOwnLaserRef.current = syncOwnLaser;
  }, [syncOwnLaser]);

  const endOwnLaser = useCallback(() => {
    laserPointerIdRef.current = null;
    if (laserSyncRafRef.current !== null) {
      cancelAnimationFrame(laserSyncRafRef.current);
      laserSyncRafRef.current = null;
    }
    if (laserTrailsRef.current.delete("self")) {
      awareness.setLocalStateField("laser", null);
      kickLaserLoop();
    }
  }, [awareness, kickLaserLoop]);

  const appendOwnLaserPoint = useCallback(
    (point: { x: number; y: number }) => {
      const now = Date.now();
      const trails = laserTrailsRef.current;
      let trail = trails.get("self");
      const color = getColorForUser(user?.id ?? "guest");
      if (trail && trail.points.length > 0) {
        const last = trail.points[trail.points.length - 1];
        if (now - last.t > LASER_GAP_RESET_MS) {
          trail.points = [];
        }
      }
      if (!trail) {
        trail = { points: [], color };
        trails.set("self", trail);
      }
      trail.color = color;
      trail.points.push({ x: point.x, y: point.y, t: now });
      if (trail.points.length > LASER_MAX_POINTS) {
        trail.points.splice(0, trail.points.length - LASER_MAX_POINTS);
      }
      syncOwnLaser();
      kickLaserLoop();
    },
    [kickLaserLoop, syncOwnLaser, user]
  );

  useEffect(() => {
    const collect = ({
      added,
      updated,
      removed,
    }: {
      added: number[];
      updated: number[];
      removed: number[];
    }) => {
      const receivedAt = Date.now();
      let changed = false;
      for (const clientId of removed) {
        if (laserTrailsRef.current.delete(clientId)) changed = true;
      }
      const states = awareness.getStates();
      [...added, ...updated].forEach((clientId) => {
        if (clientId === awareness.clientID) return;
        const record = (states.get(clientId) ?? null) as {
          laser?: unknown;
          user?: { color?: string };
        } | null;
        const points = parseLaserField(record?.laser, receivedAt);
        if (!points) {
          if (laserTrailsRef.current.delete(clientId)) changed = true;
          return;
        }
        laserTrailsRef.current.set(clientId, {
          points,
          color: record?.user?.color ?? "#a1a1aa",
        });
        changed = true;
      });
      if (changed) kickLaserLoop();
    };
    awareness.on("update", collect);
    return () => {
      awareness.off("update", collect);
    };
  }, [awareness, kickLaserLoop]);

  useEffect(() => {
    return () => {
      if (laserFrameRef.current !== null) {
        cancelAnimationFrame(laserFrameRef.current);
        laserFrameRef.current = null;
      }
      if (laserSyncRafRef.current !== null) {
        cancelAnimationFrame(laserSyncRafRef.current);
        laserSyncRafRef.current = null;
      }
    };
  }, []);

  const moveEraserRing = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const ring = eraserRingRef.current;
      if (!ring) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const size = ERASER_HIT_RADIUS * 2 * viewportRef.current.scale;
      ring.style.width = `${size}px`;
      ring.style.height = `${size}px`;
      ring.style.transform = `translate(${event.clientX - rect.left - size / 2}px, ${
        event.clientY - rect.top - size / 2
      }px)`;
      ring.style.opacity = "1";
    },
    []
  );

  const hideEraserRing = useCallback(() => {
    const ring = eraserRingRef.current;
    if (ring) ring.style.opacity = "0";
  }, []);

  const scheduleDeferredTask = useCallback((callback: () => void, delayMs: number) => {
    const timer = setTimeout(() => {
      deferredTaskTimersRef.current.delete(timer);
      callback();
    }, delayMs);
    deferredTaskTimersRef.current.add(timer);
  }, []);

  const clearDeferredTasks = useCallback(() => {
    deferredTaskTimersRef.current.forEach((timer) => clearTimeout(timer));
    deferredTaskTimersRef.current.clear();
  }, []);

  const toCanvasPoint = useCallback(
    (screenX: number, screenY: number, rect: DOMRect) => {
      const relX = screenX - rect.left;
      const relY = screenY - rect.top;
      return {
        x: (relX - viewport.translateX) / viewport.scale,
        y: (relY - viewport.translateY) / viewport.scale,
      };
    },
    [viewport]
  );

  useEffect(() => {
    if (!engineRef.current) {
      engineRef.current = new ToolEngine(doc, pageId, tool, settings);
    }
    engineRef.current.setPage(pageId);
    engineRef.current.setTool(tool);
    engineRef.current.setSettings(settings);
  }, [doc, pageId, tool, settings]);

  useEffect(() => {
    rotateSessionRef.current = null;
    resizeSessionRef.current = null;
    arrowEndSessionRef.current = null;
  }, [tool]);

  useEffect(() => {
    if (tool !== "laser") endOwnLaser();
  }, [endOwnLaser, tool]);

  useEffect(() => {
    if (!selectedId) return;
    if (!elements.some((element) => element.id === selectedId)) {
      setSelectedId(null);
    }
  }, [elements, selectedId]);

  useEffect(() => {
    if (!editingElementId) return;
    if (!elements.some((element) => element.id === editingElementId && isEditableElement(element))) {
      setEditingElementId(null);
      setEditingText("");
    }
  }, [elements, editingElementId]);

  useEffect(() => {
    setStickyScrollOffsets((prev) => {
      const next: Record<string, number> = {};
      for (const element of elements) {
        if (element.type !== "sticky") continue;
        const offset = prev[element.id] ?? 0;
        const maxScroll = getMaxStickyScroll(element);
        const clamped = Math.min(Math.max(offset, 0), maxScroll);
        if (clamped > 0) {
          next[element.id] = clamped;
        }
      }
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        prevKeys.every((key) => prev[key] === next[key])
      ) {
        return prev;
      }
      return next;
    });
  }, [elements]);

  useEffect(() => {
    const state = awareness.getLocalState() ?? {};
    awareness.setLocalState({
      ...state,
      user: {
        id: user?.id ?? "guest",
        name: user?.name ?? "Guest",
        color: getColorForUser(user?.id ?? "guest"),
      },
    });
  }, [awareness, user]);

  useEffect(() => {
    const imageSources = new Set<string>();
    let cancelled = false;

    for (const element of elements) {
      if (element.type !== "image") continue;
      imageSources.add(element.src);
      if (imageCacheRef.current.has(element.src)) continue;

      const image = new Image();
      image.onload = () => {
        if (cancelled) return;
        imageCacheRef.current.set(element.src, image);
        setImageVersion((value) => value + 1);
      };
      image.onerror = () => {
        if (cancelled) return;
        imageCacheRef.current.delete(element.src);
      };
      image.src = element.src;
    }

    for (const src of Array.from(imageCacheRef.current.keys())) {
      if (!imageSources.has(src)) {
        imageCacheRef.current.delete(src);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [elements]);

  const scheduleCursorSync = useCallback(
    (x: number, y: number) => {
      latestCursorRef.current = { x, y };
      if (cursorRafRef.current !== null) return;
      cursorRafRef.current = requestAnimationFrame(() => {
        cursorRafRef.current = null;
        const cursor = latestCursorRef.current;
        if (!cursor) return;
        awareness.setLocalStateField("cursor", cursor);
      });
    },
    [awareness]
  );

  const clearCursor = useCallback(() => {
    if (cursorRafRef.current !== null) {
      cancelAnimationFrame(cursorRafRef.current);
      cursorRafRef.current = null;
    }
    latestCursorRef.current = null;
    awareness.setLocalStateField("cursor", null);
  }, [awareness]);

  useEffect(() => {
    if (tool !== "pan") return;
    clearCursor();
  }, [clearCursor, tool]);

  useEffect(() => {
    return () => {
      pendingMoveRef.current = null;
      if (renderFrameRef.current !== null) {
        cancelAnimationFrame(renderFrameRef.current);
        renderFrameRef.current = null;
      }
      renderQueuedRef.current = false;
      clearDeferredTasks();
      clearCursor();
    };
  }, [clearCursor, clearDeferredTasks]);

  const startEditingById = useCallback(
    (elementId: string | null) => {
      if (locked || !elementId) return;
      const freshElements = getPageElements(doc, pageId);
      const element = freshElements.find(
        (item): item is EditableElement =>
          item.id === elementId && isEditableElement(item)
      );
      if (!element) return;
      setSelectedId(element.id);
      setEditingElementId(element.id);
      setEditingText(element.text);
    },
    [doc, locked, pageId]
  );

  const commitEditing = useCallback(() => {
    if (!editingElementId) return;
    const element = getPageElements(doc, pageId).find(
      (item): item is EditableElement =>
        item.id === editingElementId && isEditableElement(item)
    );
    const text = editingText.replace(/\r\n/g, "\n");
    if (element) {
      if (element.type === "text") {
        if (text.trim().length === 0) {
          removeElement(doc, pageId, element.id);
          if (selectedId === element.id) {
            setSelectedId(null);
          }
        } else {
          const bounds = measureTextBounds(text, element.fontSize);
          updateElement(doc, pageId, {
            ...element,
            text,
            width: bounds.width,
            height: bounds.height,
          });
        }
      } else {
        updateElement(doc, pageId, { ...element, text });
      }
    }
    setEditingElementId(null);
    setEditingText("");
  }, [doc, editingElementId, editingText, pageId, selectedId]);

  const handleEditingTextChange = useCallback(
    (value: string) => {
      setEditingText(value);
      if (!editingElementId) return;
      const element = getPageElements(doc, pageId).find(
        (item): item is EditableElement =>
          item.id === editingElementId && isEditableElement(item)
      );
      if (!element) return;
      const text = value.replace(/\r\n/g, "\n");
      if (element.type === "text") {
        const bounds = measureTextBounds(text.length > 0 ? text : " ", element.fontSize);
        updateElement(doc, pageId, {
          ...element,
          text,
          width: bounds.width,
          height: bounds.height,
        });
      } else {
        updateElement(doc, pageId, { ...element, text });
      }
    },
    [doc, editingElementId, pageId]
  );

  useEffect(() => {
    if (!editingElementId) return;
    const editor = textEditorRef.current;
    if (!editor) return;
    editor.focus();
    const end = editor.value.length;
    editor.setSelectionRange(end, end);
  }, [editingElementId]);

  useEffect(() => {
    if (locked || editingElementId) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (target?.isContentEditable || tag === "input" || tag === "textarea" || tag === "select") {
        return;
      }

      if (event.key === "Enter" && selectedId && tool === "select") {
        const element = elements.find(
          (item): item is EditableElement =>
            item.id === selectedId && isEditableElement(item)
        );
        if (element) {
          event.preventDefault();
          startEditingById(element.id);
        }
      }

      if ((event.key === "Delete" || event.key === "Backspace") && selectedId && tool === "select") {
        event.preventDefault();
        removeElement(doc, pageId, selectedId);
        setSelectedId(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [locked, editingElementId, selectedId, tool, elements, startEditingById, doc, pageId]);

  const flushPendingMove = useCallback(() => {
    const point = pendingMoveRef.current;
    pendingMoveRef.current = null;
    if (!point || locked) return;
    lastMoveWriteRef.current = performance.now();
    engineRef.current?.onPointerMove(point);
  }, [locked]);

  const queuePointerMove = useCallback(
    (point: { x: number; y: number; pressure?: number }) => {
      pendingMoveRef.current = point;
      if (performance.now() - lastMoveWriteRef.current < MOVE_WRITE_INTERVAL_MS) return;
      flushPendingMove();
    },
    [flushPendingMove]
  );

  const drawCanvas = useCallback(() => {
    const canvas = resolvedCanvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const rect = container.getBoundingClientRect();
    const scale = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(rect.width * scale));
    const pixelHeight = Math.max(1, Math.round(rect.height * scale));
    const previousMetrics = canvasMetricsRef.current;
    if (
      !previousMetrics ||
      previousMetrics.pixelWidth !== pixelWidth ||
      previousMetrics.pixelHeight !== pixelHeight ||
      previousMetrics.scale !== scale
    ) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      canvasMetricsRef.current = { pixelWidth, pixelHeight, scale };
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.translate(viewport.translateX, viewport.translateY);
    ctx.scale(viewport.scale, viewport.scale);
    const renderedElements = editingElementId
      ? elements.flatMap((element) => {
          if (element.id !== editingElementId) return [element];
          if (element.type === "sticky") {
            return [{ ...element, text: "" }];
          }
          return [];
        })
      : elements;
    const renderList = buildRenderList(renderedElements).map((element) => {
      if (element.type !== "sticky") return element;
      const maxScroll = getMaxStickyScroll(element);
      const offset = stickyScrollOffsets[element.id] ?? 0;
      const clamped = Math.min(Math.max(offset, 0), maxScroll);
      if (clamped === 0) return element;
      return { ...element, stickyScrollOffset: clamped };
    });
    renderCanvas(ctx, renderList, rect.width, rect.height, imageCacheRef.current, viewport);
  }, [elements, editingElementId, imageVersion, stickyScrollOffsets, viewport]);

  useEffect(() => {
    drawRef.current = drawCanvas;
  }, [drawCanvas]);

  const flushScheduledRender = useCallback(() => {
    renderFrameRef.current = null;
    if (!renderQueuedRef.current) return;
    renderQueuedRef.current = false;
    drawRef.current();
  }, []);

  const scheduleRender = useCallback(() => {
    renderQueuedRef.current = true;
    if (renderFrameRef.current !== null) return;
    renderFrameRef.current = requestAnimationFrame(flushScheduledRender);
  }, [flushScheduledRender]);

  useResizeObserver(containerRef, scheduleRender);

  useEffect(() => {
    scheduleRender();
  }, [scheduleRender, drawCanvas]);

  const runStressTest = useCallback(async () => {
    if (stressRunningRef.current || locked) return;
    const engine = engineRef.current;
    const container = containerRef.current;
    if (!engine || !container) return;

    stressRunningRef.current = true;
    const previousTool = tool;
    const strokeCount = 8;
    const framesPerStroke = 16;
    const movesPerFrame = 14;
    let queuedMoveEvents = 0;
    const startTime = performance.now();

    try {
      engine.setTool("pen");
      const rect = container.getBoundingClientRect();
      const centerX = rect.width * 0.5;
      const centerY = rect.height * 0.5;
      const radius = Math.max(24, Math.min(rect.width, rect.height) * 0.22);

      for (let strokeIndex = 0; strokeIndex < strokeCount; strokeIndex += 1) {
        const startAngle = (Math.PI * 2 * strokeIndex) / strokeCount;
        const startPoint = {
          x: centerX + Math.cos(startAngle) * radius,
          y: centerY + Math.sin(startAngle) * radius,
          pressure: 0.6,
        };
        engine.onPointerDown(startPoint);
        scheduleCursorSync(startPoint.x, startPoint.y);

        for (let frame = 0; frame < framesPerStroke; frame += 1) {
          for (let burst = 0; burst < movesPerFrame; burst += 1) {
            const moveIndex = frame * movesPerFrame + burst + 1;
            const t = moveIndex / (framesPerStroke * movesPerFrame);
            const angle = startAngle + t * Math.PI * 3.6;
            const wobble = Math.sin((strokeIndex + 1) * t * Math.PI * 4) * 12;
            const point = {
              x: centerX + Math.cos(angle) * (radius + wobble),
              y: centerY + Math.sin(angle) * (radius - wobble * 0.4),
              pressure: 0.25 + ((moveIndex + strokeIndex) % 5) * 0.15,
            };
            queuePointerMove(point);
            queuedMoveEvents += 1;
          }

          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
          });
        }

        flushPendingMove();
        engine.onPointerUp();
      }

      engine.setTool(previousTool);
      setSelectedId(engine.getSelectedId() ?? null);
      clearCursor();
      scheduleRender();

      onStressTestComplete?.({
        durationMs: performance.now() - startTime,
        strokeCount,
        frameCount: strokeCount * framesPerStroke,
        queuedMoveEvents,
      });
    } finally {
      engine.setTool(previousTool);
      stressRunningRef.current = false;
    }
  }, [
    clearCursor,
    flushPendingMove,
    locked,
    onStressTestComplete,
    queuePointerMove,
    scheduleCursorSync,
    scheduleRender,
    tool,
  ]);

  useEffect(() => {
    if (stressTestRequestId == null) return;
    if (stressTestRequestId === lastStressRequestRef.current) return;
    lastStressRequestRef.current = stressTestRequestId;
    void runStressTest();
  }, [runStressTest, stressTestRequestId]);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      doc.transact(() => {
        if (editingElementId) {
          commitEditing();
        }
        if (tool === "pan") {
          clearCursor();
          onPanStart?.(event.clientX, event.clientY);
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const canvasPoint = toCanvasPoint(event.clientX, event.clientY, rect);
        const point = { x: canvasPoint.x, y: canvasPoint.y, pressure: event.pressure };
        if (tool === "laser") {
          event.currentTarget.setPointerCapture(event.pointerId);
          laserTrailsRef.current.delete("self");
          laserPointerIdRef.current = event.pointerId;
          appendOwnLaserPoint(point);
          scheduleCursorSync(point.x, point.y);
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        pendingMoveRef.current = null;
        if (!locked) {
          undoManager?.stopCapturing();
          if (tool === "select" && selectedId) {
            const selectedElement = elements.find((element) => element.id === selectedId) ?? null;
            if (selectedElement) {
              const selectedBounds = getSelectionBoundsForElement(selectedElement);
              if (isRotatableElement(selectedElement) && isPointOnRotateHandle(selectedBounds, point)) {
                const center = {
                  x: selectedBounds.x + selectedBounds.width / 2,
                  y: selectedBounds.y + selectedBounds.height / 2,
                };
                event.preventDefault();
                rotateSessionRef.current = {
                  elementId: selectedElement.id,
                  center,
                  startPointerAngle: Math.atan2(point.y - center.y, point.x - center.x),
                  startRotation: getElementRotation(selectedElement),
                  startElement: selectedElement,
                };
                scheduleCursorSync(point.x, point.y);
                return;
              }

              const arrowEnd = isArrow(selectedElement)
                ? getArrowEndAtPoint(selectedElement, point)
                : null;
              if (arrowEnd) {
                event.preventDefault();
                arrowEndSessionRef.current = { elementId: selectedElement.id, end: arrowEnd };
                scheduleCursorSync(point.x, point.y);
                return;
              }

              const canResize = isResizableElement(selectedElement);
              if (canResize) {
                const handle = getResizeHandleAtPoint(selectedBounds, point);
                if (handle) {
                  event.preventDefault();
                  const rotation = getElementRotation(selectedElement);
                  const rotated = Math.abs(rotation) >= ROTATION_EPSILON;
                  const localBounds = rotated ? getBoundsForElement(selectedElement) : selectedBounds;
                  resizeSessionRef.current = {
                    ...startResizeFrame(localBounds, rotation, handle, point),
                    elementId: selectedElement.id,
                    startElement: selectedElement,
                  };
                  scheduleCursorSync(point.x, point.y);
                  return;
                }
              }
            }
          }

          engineRef.current?.onPointerDown(point);
          const nextSelectedId = engineRef.current?.getSelectedId() ?? null;
          setSelectedId(nextSelectedId);
          if (tool === "text" || tool === "sticky") {
            scheduleDeferredTask(() => startEditingById(nextSelectedId), 0);
            if (onToolChange) {
              scheduleDeferredTask(() => onToolChange("select"), 10);
            }
          }
        }
        scheduleCursorSync(point.x, point.y);
      });
    },
    [
      appendOwnLaserPoint,
      commitEditing,
      clearCursor,
      doc,
      editingElementId,
      elements,
      locked,
      onPanStart,
      onToolChange,
      scheduleCursorSync,
      scheduleDeferredTask,
      selectedId,
      startEditingById,
      toCanvasPoint,
      tool,
      undoManager,
    ]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const canvasPoint = toCanvasPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
      const point = { x: canvasPoint.x, y: canvasPoint.y, pressure: event.pressure };
      if (tool === "pan") {
        if (event.buttons) onPanMove?.(event.clientX, event.clientY);
        return;
      }
      if (tool === "laser") {
        if (laserPointerIdRef.current === event.pointerId) {
          const rect = event.currentTarget.getBoundingClientRect();
          const outside =
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom;
          if (outside) {
            endOwnLaser();
          } else {
            appendOwnLaserPoint(point);
          }
        }
        scheduleCursorSync(point.x, point.y);
        return;
      }
      if (tool === "eraser") {
        moveEraserRing(event);
      }
      if (!locked && event.buttons) {
        const rotateSession = rotateSessionRef.current;
        if (rotateSession) {
          event.preventDefault();
          const pointerAngle = Math.atan2(
            point.y - rotateSession.center.y,
            point.x - rotateSession.center.x
          );
          const delta = pointerAngle - rotateSession.startPointerAngle;
          const unsnappedRotation = normalizeRotation(rotateSession.startRotation + delta);
          const snapStep = Math.PI / 12;
          const nextRotation = event.shiftKey
            ? Math.round(unsnappedRotation / snapStep) * snapStep
            : unsnappedRotation;
          updateElement(doc, pageId, {
            ...rotateSession.startElement,
            rotation: normalizeRotation(nextRotation),
          });
          setSelectedId(rotateSession.elementId);
          scheduleCursorSync(point.x, point.y);
          return;
        }
        const arrowEndSession = arrowEndSessionRef.current;
        if (arrowEndSession) {
          event.preventDefault();
          const pageElements = getPageElements(doc, pageId);
          const arrow = pageElements.find(({ id }) => id === arrowEndSession.elementId) ?? null;
          if (isArrow(arrow)) {
            updateElement(doc, pageId, moveArrowEnd(arrow, arrowEndSession.end, point, pageElements));
          }
          scheduleCursorSync(point.x, point.y);
          return;
        }
        const resizeSession = resizeSessionRef.current;
        if (resizeSession) {
          event.preventDefault();
          const { minWidth, minHeight } = getResizeMinimums(resizeSession.startElement);
          const nextBounds = getResizedBounds(
            resizeSession.startBounds,
            resizeSession.handle,
            getFrameResizePoint(resizeSession, point),
            minWidth,
            minHeight
          );
          const nextElement = anchorResizedElement(
            applyResizedBounds(resizeSession.startElement, resizeSession.startBounds, nextBounds),
            resizeSession
          );
          updateElement(doc, pageId, nextElement);
          setSelectedId(resizeSession.elementId);
          scheduleCursorSync(point.x, point.y);
          return;
        }
        queuePointerMove(point);
      }
      scheduleCursorSync(point.x, point.y);
    },
    [
      appendOwnLaserPoint,
      doc,
      endOwnLaser,
      locked,
      moveEraserRing,
      onPanMove,
      pageId,
      queuePointerMove,
      scheduleCursorSync,
      toCanvasPoint,
      tool,
    ]
  );

  const handlePointerUp = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (tool === "pan") {
      clearCursor();
      onPanEnd?.();
      return;
    }
    if (tool === "laser") {
      if (laserPointerIdRef.current === event.pointerId) endOwnLaser();
      return;
    }
    const rotateSession = rotateSessionRef.current;
    if (rotateSession) {
      rotateSessionRef.current = null;
      setSelectedId(rotateSession.elementId);
      clearCursor();
      return;
    }
    if (arrowEndSessionRef.current) {
      arrowEndSessionRef.current = null;
      clearCursor();
      return;
    }
    const resizeSession = resizeSessionRef.current;
    if (resizeSession) {
      resizeSessionRef.current = null;
      setSelectedId(resizeSession.elementId);
      clearCursor();
      return;
    }
    if (!locked) {
      doc.transact(() => {
        flushPendingMove();
        engineRef.current?.onPointerUp();
      });
      setSelectedId(engineRef.current?.getSelectedId() ?? null);
    }
    clearCursor();
  }, [doc, locked, clearCursor, endOwnLaser, flushPendingMove, onPanEnd, tool]);

  const handlePointerLeave = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      hideEraserRing();
      if (tool === "pan") {
        clearCursor();
        onPanEnd?.();
        return;
      }
      if (tool === "laser") {
        if (laserPointerIdRef.current === event.pointerId) endOwnLaser();
        clearCursor();
        return;
      }
      handlePointerUp(event);
    },
    [clearCursor, endOwnLaser, handlePointerUp, hideEraserRing, tool, onPanEnd]
  );

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLCanvasElement>) => {
      if (editingElementId) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const canvasPoint = toCanvasPoint(event.clientX, event.clientY, rect);
      const sticky = [...elements]
        .reverse()
        .find(
          (element): element is StickyElement =>
            element.type === "sticky" && hitTestElement(element, canvasPoint, 0)
        );
      if (sticky) {
        const maxScroll = getMaxStickyScroll(sticky);
        if (maxScroll > 0) {
          event.preventDefault();
          event.stopPropagation();
          setStickyScrollOffsets((prev) => {
            const current = prev[sticky.id] ?? 0;
            const next = Math.min(Math.max(current + event.deltaY, 0), maxScroll);
            if (Math.abs(next - current) < 0.5) return prev;
            return { ...prev, [sticky.id]: next };
          });
          return;
        }
      }
      event.preventDefault();
      onViewportWheel?.(event);
    },
    [editingElementId, elements, toCanvasPoint, onViewportWheel]
  );

  const handleDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>) => {
      if (locked) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const point = toCanvasPoint(event.clientX, event.clientY, rect);
      const hit = [...elements]
        .reverse()
        .find((element) => isEditableElement(element) && hitTestElement(element, point));
      if (hit && isEditableElement(hit)) {
        startEditingById(hit.id);
        if (tool !== "select" && onToolChange) {
          onToolChange("select");
        }
      } else if (tool === "select") {
        const id = engineRef.current ? (() => {
          engineRef.current.setTool("text");
          engineRef.current.onPointerDown(point);
          const newId = engineRef.current.getSelectedId();
          engineRef.current.setTool("select");
          return newId;
        })() : null;
        if (id) {
          setSelectedId(id);
          scheduleDeferredTask(() => startEditingById(id), 0);
        }
      }
    },
    [
      elements,
      locked,
      onToolChange,
      scheduleDeferredTask,
      startEditingById,
      toCanvasPoint,
      tool,
    ]
  );

  const selectedElement = useMemo(
    () => elements.find((element) => element.id === selectedId) ?? null,
    [elements, selectedId]
  );

  const editingElement = useMemo(() => {
    if (!editingElementId) return null;
    const element = elements.find((item) => item.id === editingElementId);
    if (!element || !isEditableElement(element)) return null;
    return element;
  }, [editingElementId, elements]);

  const editingTextBounds = useMemo(() => {
    if (!editingElement || editingElement.type !== "text") return null;
    return measureTextBounds(
      editingText.length > 0 ? editingText : " ",
      editingElement.fontSize
    );
  }, [editingElement, editingText]);

  const editorStyle = useMemo<CSSProperties | null>(() => {
    if (!editingElement) return null;
    if (editingElement.type === "text") {
      return {
        position: "absolute",
        left: editingElement.x,
        top: editingElement.y,
        minWidth: 1,
        width: Math.max(1, (editingTextBounds?.width ?? 40) + 4),
        minHeight: Math.max(editingElement.fontSize * 1.4, 24),
        height: Math.max(
          editingElement.fontSize * 1.4,
          (editingTextBounds?.height ?? editingElement.fontSize * 1.4) + 2
        ),
        color: editingElement.color,
        fontSize: editingElement.fontSize,
        fontFamily: FONT_STACK,
        lineHeight: "1.3",
        border: "none",
        borderRadius: 0,
        backgroundColor: "transparent",
        padding: 0,
        margin: 0,
        resize: "none",
        overflow: "hidden",
        outline: "none",
        boxShadow: "none",
        zIndex: 100,
        caretColor: editingElement.color,
        whiteSpace: "pre",
        wordBreak: "keep-all",
      };
    }

    return {
      position: "absolute",
      left: editingElement.x + 8,
      top: editingElement.y + 8,
      width: Math.max(60, editingElement.width - 16),
      height: Math.max(40, editingElement.height - 16),
      color: editingElement.textColor,
      fontSize: editingElement.fontSize,
      fontFamily: FONT_STACK,
      lineHeight: "1.25",
      border: "none",
      borderRadius: 6,
      backgroundColor: "transparent",
      padding: 0,
      resize: "none",
      outline: "none",
      zIndex: 100,
      caretColor: editingElement.textColor,
      overflowY: "auto",
      overflowX: "hidden",
      whiteSpace: "pre-wrap",
      wordBreak: "break-word",
    };
  }, [editingElement, editingTextBounds]);

  const selectionBounds = useMemo(
    () => (selectedElement ? getSelectionBoundsForElement(selectedElement) : null),
    [selectedElement]
  );
  const selectedRotation = useMemo(
    () => getElementRotation(selectedElement),
    [selectedElement]
  );
  const selectionHandles = useMemo<CSSProperties[]>(() => {
    if (isArrow(selectedElement) && selectionBounds) {
      const ends = getArrowEnds(selectedElement);
      const inset = SELECTION_PADDING - SELECTION_BORDER - HANDLE_SIZE / 2;
      return [ends.start, ends.end].map((point) => ({
        left: point.x - selectionBounds.x + inset,
        top: point.y - selectionBounds.y + inset,
      }));
    }
    if (!isResizableElement(selectedElement)) return [];
    return [
      { left: -4, top: -4 },
      { right: -4, top: -4 },
      { left: -4, bottom: -4 },
      { right: -4, bottom: -4 },
    ];
  }, [selectedElement, selectionBounds]);
  const canRotateSelectedElement = useMemo(
    () => isRotatableElement(selectedElement),
    [selectedElement]
  );
  const rotateHandleOffsetTop = 4 - ROTATE_HANDLE_OFFSET;
  const rotateHandleCenterX = selectionBounds
    ? (Math.max(1, selectionBounds.width) + 8) / 2
    : 0;
  const rotateHandleConnectorTop = rotateHandleOffsetTop + 6;
  const rotateHandleConnectorHeight = Math.max(8, -rotateHandleConnectorTop);
  const rotateHandleCenterY = rotateHandleOffsetTop;
  const rotateHandleVisible = Boolean(selectionBounds && canRotateSelectedElement);
  const rotationDegrees = (selectedRotation * 180) / Math.PI;
  const rotationLabel = `${Math.round(rotationDegrees)}deg`;

  const toolCursor =
    tool === "pan"
      ? "grab"
      : tool === "select"
        ? "default"
        : tool === "text"
          ? "text"
          : tool === "eraser"
            ? "none"
            : "crosshair";

  return (
    <div ref={containerRef} className="w-full h-full relative">
      <canvas
        ref={resolvedCanvasRef}
        className="w-full h-full"
        style={{
          touchAction: "manipulation",
          cursor: toolCursor,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onPointerCancel={handlePointerLeave}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
      />
      <canvas
        ref={laserOverlayRef}
        className="absolute inset-0 pointer-events-none"
        aria-hidden
      />
      {tool === "eraser" ? (
        <div
          ref={eraserRingRef}
          className="absolute left-0 top-0 pointer-events-none rounded-full"
          style={{
            border: "1.5px solid rgba(255,255,255,0.65)",
            backgroundColor: "rgba(255,255,255,0.08)",
            opacity: 0,
          }}
          aria-hidden
        />
      ) : null}
      <div
        style={{
          position: "absolute",
          inset: 0,
          transform: `translate(${viewport.translateX}px, ${viewport.translateY}px) scale(${viewport.scale})`,
          transformOrigin: "0 0",
          pointerEvents: "none",
        }}
      >
        {selectionBounds && tool === "select" && !editingElement ? (
          <div
            className="absolute pointer-events-none"
            style={{
              left: selectionBounds.x - SELECTION_PADDING,
              top: selectionBounds.y - SELECTION_PADDING,
              width: Math.max(1, selectionBounds.width) + 8,
              height: Math.max(1, selectionBounds.height) + 8,
              border: `${SELECTION_BORDER}px solid ${SELECTION_COLOR}`,
              borderRadius: 4,
            }}
          >
            {selectionHandles.map((position, index) => (
              <div
                key={index}
                className="absolute"
                style={{
                  ...position,
                  width: HANDLE_SIZE,
                  height: HANDLE_SIZE,
                  borderRadius: 1,
                  backgroundColor: "#fff",
                  border: `1.5px solid ${SELECTION_COLOR}`,
                }}
              />
            ))}
            {rotateHandleVisible ? (
              <>
                <div
                  className="absolute"
                  style={{
                    left: rotateHandleCenterX - 1,
                    top: rotateHandleConnectorTop,
                    width: 2,
                    height: rotateHandleConnectorHeight,
                    backgroundColor: SELECTION_COLOR,
                  }}
                />
                <div
                  className="absolute"
                  style={{
                    left: rotateHandleCenterX - 6,
                    top: rotateHandleCenterY - 6,
                    width: 12,
                    height: 12,
                    borderRadius: 999,
                    backgroundColor: "#fff",
                    border: `1.5px solid ${SELECTION_COLOR}`,
                  }}
                  title={`Rotation: ${rotationLabel}`}
                />
              </>
            ) : null}
          </div>
        ) : null}
        {editingElement && editorStyle ? (
          <>
            {(() => {
              const b = getBoundsForElement(editingElement);
              return (
                <div
                  className="absolute pointer-events-none"
                  style={{
                    left: b.x - 4,
                    top: b.y - 4,
                    width: Math.max(1, b.width) + 8,
                    height: Math.max(1, Math.max(b.height, editingElement.fontSize * 1.4)) + 8,
                    border: "1px dashed rgba(249, 95, 74, 0.55)",
                    borderRadius: 4,
                    zIndex: 99,
                  }}
                />
              );
            })()}
            <textarea
              ref={textEditorRef}
              value={editingText}
              onChange={(event) => handleEditingTextChange(event.target.value)}
              onWheel={(event) => event.stopPropagation()}
              onBlur={() => commitEditing()}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  commitEditing();
                  return;
                }
                if (
                  editingElement.type === "text" &&
                  event.key === "Enter" &&
                  !event.shiftKey
                ) {
                  event.preventDefault();
                  commitEditing();
                } else if (
                  editingElement.type === "sticky" &&
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey)
                ) {
                  event.preventDefault();
                  commitEditing();
                }
              }}
              spellCheck={false}
              placeholder={editingElement.type === "sticky" ? "Type something" : undefined}
              style={{ ...editorStyle, position: "absolute", pointerEvents: "auto" }}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
