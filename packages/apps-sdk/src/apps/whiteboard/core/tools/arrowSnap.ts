import {
  containsPoint,
  getBoundsForElement,
  rotateAround,
  translateElement,
  type Bounds,
} from "#whiteboard/geometry";
import type { ArrowElement, Point, WhiteboardElement } from "../model/types.js";

export const ARROW_SNAP_DISTANCE = 16;
export const ARROW_SNAP_GAP = 6;

export type ArrowSnap = { point: Point; targetId: string };

type SnapTarget = { id: string; bounds: Bounds; ellipse: boolean; rotation: number };

function toSnapTarget(element: WhiteboardElement): SnapTarget | null {
  const rotation = element.rotation ?? 0;
  if (element.type === "shape") {
    if (element.shape !== "rect" && element.shape !== "ellipse") return null;
    return {
      id: element.id,
      bounds: getBoundsForElement(element),
      ellipse: element.shape === "ellipse",
      rotation,
    };
  }
  if (element.type === "sticky" || element.type === "image" || element.type === "text") {
    return { id: element.id, bounds: getBoundsForElement(element), ellipse: false, rotation };
  }
  return null;
}

function centerOf({ bounds }: SnapTarget): Point {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

function outlinePointToward(target: SnapTarget, toward: Point, gap: number): Point {
  const center = centerOf(target);
  const hw = target.bounds.width / 2;
  const hh = target.bounds.height / 2;
  const local = rotateAround(toward, center, -target.rotation);
  let dx = local.x - center.x;
  let dy = local.y - center.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) {
    dx = 0;
    dy = -1;
  } else {
    dx /= length;
    dy /= length;
  }
  let distance: number;
  if (target.ellipse) {
    const denom = Math.sqrt(
      (hw > 0 ? (dx * dx) / (hw * hw) : Infinity) +
        (hh > 0 ? (dy * dy) / (hh * hh) : Infinity),
    );
    distance = Number.isFinite(denom) && denom > 0 ? 1 / denom : 0;
  } else {
    const tx = Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity;
    distance = Math.min(tx, ty);
    if (!Number.isFinite(distance)) distance = 0;
  }
  return rotateAround(
    { x: center.x + dx * (distance + gap), y: center.y + dy * (distance + gap) },
    center,
    target.rotation,
  );
}

function isWithin(target: SnapTarget, point: Point, padding: number): boolean {
  const center = centerOf(target);
  const local = rotateAround(point, center, -target.rotation);
  if (!target.ellipse) return containsPoint(target.bounds, local, padding);
  const rx = target.bounds.width / 2 + padding;
  const ry = target.bounds.height / 2 + padding;
  if (rx <= 0 || ry <= 0) return false;
  const dx = (local.x - center.x) / rx;
  const dy = (local.y - center.y) / ry;
  return dx * dx + dy * dy <= 1;
}

function isMarkWithinShape(target: SnapTarget, otherEnd: Point): boolean {
  return isWithin(target, otherEnd, 0);
}

type SnapOptions = { excludeIds?: readonly string[]; distance?: number; gap?: number };

function findSnapTarget(
  point: Point,
  otherEnd: Point,
  elements: readonly WhiteboardElement[],
  options: SnapOptions,
): SnapTarget | null {
  const distance = options.distance ?? ARROW_SNAP_DISTANCE;
  const exclude = new Set(options.excludeIds ?? []);
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index];
    if (!element || exclude.has(element.id)) continue;
    const target = toSnapTarget(element);
    if (!target || target.bounds.width <= 0 || target.bounds.height <= 0) continue;
    if (!isWithin(target, point, distance)) continue;
    if (isMarkWithinShape(target, otherEnd)) continue;
    return target;
  }
  return null;
}

export function snapArrowEndpoint(
  point: Point,
  otherEnd: Point,
  elements: readonly WhiteboardElement[],
  options: SnapOptions = {},
): ArrowSnap | null {
  const target = findSnapTarget(point, otherEnd, elements, options);
  if (!target) return null;
  return {
    point: outlinePointToward(target, otherEnd, options.gap ?? ARROW_SNAP_GAP),
    targetId: target.id,
  };
}

function isSameElementLink(startTarget: SnapTarget | null, endTarget: SnapTarget | null): boolean {
  return startTarget !== null && startTarget.id === endTarget?.id;
}

function keepHeadAttachedOnly(
  endTarget: SnapTarget,
  start: Point,
  end: Point,
  gap: number,
): { start: Point; end: Point; endTargetId: string } | null {
  const head = outlinePointToward(endTarget, start, gap);
  if (!pointsForward(start, head, start, end)) return null;
  return { start, end: head, endTargetId: endTarget.id };
}

type ArrowEnds = { start: Point; end: Point; startTargetId?: string; endTargetId?: string };
export type ArrowEnd = "start" | "end";

function aimEnds(
  start: Point,
  end: Point,
  startTarget: SnapTarget | null,
  endTarget: SnapTarget | null,
  gap: number,
) {
  const anchors = {
    start: startTarget ? centerOf(startTarget) : start,
    end: endTarget ? centerOf(endTarget) : end,
  };
  const outline = {
    start: startTarget ? outlinePointToward(startTarget, anchors.end, gap) : start,
    end: endTarget ? outlinePointToward(endTarget, anchors.start, gap) : end,
  };
  return { anchors, outline };
}

export function snapArrow(
  start: Point,
  end: Point,
  elements: readonly WhiteboardElement[],
  options: SnapOptions = {},
): ArrowEnds {
  const gap = options.gap ?? ARROW_SNAP_GAP;
  const endTarget = findSnapTarget(end, start, elements, options);
  const startTarget = findSnapTarget(start, end, elements, options);
  if (isSameElementLink(startTarget, endTarget)) {
    return { start, end };
  }
  const paired = aimEnds(start, end, startTarget, endTarget, gap).outline;
  if (pointsForward(paired.start, paired.end, start, end)) {
    return {
      ...paired,
      ...(startTarget ? { startTargetId: startTarget.id } : {}),
      ...(endTarget ? { endTargetId: endTarget.id } : {}),
    };
  }
  const headOnly = endTarget && keepHeadAttachedOnly(endTarget, start, end, gap);
  return headOnly ?? { start, end };
}

const MIN_SNAPPED_ARROW_LENGTH = 4;

function pointsForward(from: Point, to: Point, drawnFrom: Point, drawnTo: Point): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < MIN_SNAPPED_ARROW_LENGTH) return false;
  return dx * (drawnTo.x - drawnFrom.x) + dy * (drawnTo.y - drawnFrom.y) > 0;
}

export const isArrow = (element: WhiteboardElement | null): element is ArrowElement =>
  element?.type === "shape" && element.shape === "arrow";

export const isAttachedArrow = (element: WhiteboardElement | null): element is ArrowElement =>
  isArrow(element) && Boolean(element.startTargetId || element.endTargetId);

export function placeArrow(arrow: ArrowElement, ends: ArrowEnds): ArrowElement {
  return {
    ...arrow,
    x: ends.start.x,
    y: ends.start.y,
    width: ends.end.x - ends.start.x,
    height: ends.end.y - ends.start.y,
    rotation: 0,
    startTargetId: ends.startTargetId,
    endTargetId: ends.endTargetId,
  };
}

export function getArrowEnds(arrow: ArrowElement): { start: Point; end: Point } {
  const center = { x: arrow.x + arrow.width / 2, y: arrow.y + arrow.height / 2 };
  const rotation = arrow.rotation ?? 0;
  return {
    start: rotateAround({ x: arrow.x, y: arrow.y }, center, rotation),
    end: rotateAround({ x: arrow.x + arrow.width, y: arrow.y + arrow.height }, center, rotation),
  };
}

function followTargets(
  arrow: ArrowElement,
  elementsById: ReadonlyMap<string, WhiteboardElement>,
): ArrowElement {
  const targetOf = (id: string | undefined) => {
    const element = id === undefined ? undefined : elementsById.get(id);
    return element ? toSnapTarget(element) : null;
  };
  const startTarget = targetOf(arrow.startTargetId);
  const endTarget = targetOf(arrow.endTargetId);
  const links = { startTargetId: startTarget?.id, endTargetId: endTarget?.id };
  if (!startTarget && !endTarget) return { ...arrow, ...links };
  const { start, end } = getArrowEnds(arrow);
  const { anchors, outline } = aimEnds(start, end, startTarget, endTarget, ARROW_SNAP_GAP);
  const drawn = pointsForward(outline.start, outline.end, anchors.start, anchors.end)
    ? outline
    : anchors;
  return placeArrow(arrow, { ...drawn, ...links });
}

export function followAttachedArrows(elements: WhiteboardElement[]): WhiteboardElement[] {
  if (!elements.some(isAttachedArrow)) return elements;
  const elementsById = new Map(elements.map((element) => [element.id, element]));
  return elements.map((element) =>
    isAttachedArrow(element) ? followTargets(element, elementsById) : element,
  );
}

export function detachArrowsFrom(
  targetId: string,
  drawnElements: readonly WhiteboardElement[],
): ArrowElement[] {
  const remaining = new Map(
    drawnElements
      .filter((element) => element.id !== targetId)
      .map((element) => [element.id, element]),
  );
  return drawnElements
    .filter(isAttachedArrow)
    .filter((arrow) => arrow.startTargetId === targetId || arrow.endTargetId === targetId)
    .map((arrow) => {
      const lastPlace = getArrowEnds(arrow);
      const released = followTargets(arrow, remaining);
      const next = getArrowEnds(released);
      const staysPut =
        Math.hypot(next.start.x - lastPlace.start.x, next.start.y - lastPlace.start.y) < 0.5 &&
        Math.hypot(next.end.x - lastPlace.end.x, next.end.y - lastPlace.end.y) < 0.5;
      return staysPut ? released : placeArrow(arrow, lastPlace);
    });
}

export function pullArrow(arrow: ArrowElement, from: Point, to: Point): WhiteboardElement {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) <= ARROW_SNAP_DISTANCE) return arrow;
  return translateElement({ ...arrow, startTargetId: undefined, endTargetId: undefined }, dx, dy);
}

export function moveArrowEnd(
  arrow: ArrowElement,
  end: ArrowEnd,
  point: Point,
  elements: readonly WhiteboardElement[],
): ArrowElement {
  const ends = getArrowEnds(arrow);
  const otherEnd = end === "start" ? "end" : "start";
  const otherTargetId = end === "start" ? arrow.endTargetId : arrow.startTargetId;
  const otherElement = elements.find((element) => element.id === otherTargetId);
  const otherTarget = otherElement ? toSnapTarget(otherElement) : null;
  const aim = otherTarget ? centerOf(otherTarget) : ends[otherEnd];
  const targetId = findSnapTarget(point, aim, elements, {
    excludeIds: otherTargetId === undefined ? [] : [otherTargetId],
  })?.id;
  return placeArrow(
    arrow,
    end === "start"
      ? { start: point, end: ends.end, startTargetId: targetId, endTargetId: otherTargetId }
      : { start: ends.start, end: point, startTargetId: otherTargetId, endTargetId: targetId },
  );
}
