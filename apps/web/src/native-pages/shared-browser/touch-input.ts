import type { SharedBrowserInput } from "@conclave/meeting-core/shared-browser";
import type { InputLine } from "../../app/lib/shared-browser/input-line";
import { MouseInput } from "../../app/lib/shared-browser/mouse-input";
import { isOnPage, type Point } from "../../app/lib/shared-browser/page-geometry";
import type { PageView } from "./page-view";

const TAP_DISTANCE = 10;
const SECOND_TAP_DISTANCE = 40;
const SECOND_TAP_MS = 250;
const HOLD_MS = 500;
const AXIS_RATIO = 2;
const SPEED_SAMPLE_MS = 100;
const COAST_KEEP_PER_MS = 0.998;
const COAST_STOPS_BELOW = 0.02;
const LINE_HEIGHT = 40;

export type TouchInputOptions = {
  stage: HTMLElement;
  view: PageView;
  line: InputLine;
  canUse: () => boolean;
  onMoved: (isGlide: boolean) => void;
  onTapped: (point: Point) => void;
  onTappedPast: () => void;
  onHeld: () => void;
  onMenu: (at: Point) => void;
};

export type TouchInput = {
  zoomBy: (factor: number) => void;
  scrollBy: (delta: Point) => void;
  release: () => void;
  close: () => void;
};

type Axis = "x" | "y" | "both";
type Sample = Point & { at: number };
type Gesture =
  | { kind: "press"; start: Point; isCatch: boolean }
  | { kind: "drag"; start: Point; last: Point; axis: Axis; samples: Sample[] }
  | { kind: "hold"; start: Point }
  | { kind: "select"; last: Point }
  | { kind: "pinch"; middle: Point; scalePerSpread: number };

const distance = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y);

const along = ({ x, y }: Point, axis: Axis): Point => ({
  x: axis === "y" ? 0 : x,
  y: axis === "x" ? 0 : y,
});

const mainAxis = ({ x, y }: Point): Axis => {
  if (Math.abs(y) > Math.abs(x) * AXIS_RATIO) return "y";
  return Math.abs(x) > Math.abs(y) * AXIS_RATIO ? "x" : "both";
};

export const attachTouchInput = ({
  stage,
  view,
  line,
  canUse,
  onMoved,
  onTapped,
  onTappedPast,
  onHeld,
  onMenu,
}: TouchInputOptions): TouchInput => {
  const listeners = new AbortController();
  const fingers = new Map<number, Point>();
  let gesture: Gesture | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let firstTap: { at: Point; timer: ReturnType<typeof setTimeout> } | null = null;
  let coastFrame = 0;
  let clickedAt: Point | null = null;

  const placeOf = ({ clientX, clientY }: MouseEvent): Point => {
    const { left, top } = stage.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };

  const isUsable = (place: Point) => canUse() && isOnPage(place, view.shown);

  const mouse = new MouseInput(
    line,
    (event) => {
      const place = placeOf(event);
      const point = view.pointAt(place);
      return point && { point, isInside: isUsable(place) };
    },
    (event) => event.ctrlKey || event.metaKey,
  );

  const leftButton = (type: "down" | "up", point: Point): SharedBrowserInput => ({
    type,
    ...point,
    button: "left",
    buttons: type === "down" ? 1 : 0,
    clickCount: 1,
    modifiers: 0,
  });

  const move = (point: Point, buttons: number): SharedBrowserInput => ({
    type: "move",
    ...point,
    buttons,
    modifiers: 0,
  });

  const travel = (delta: Point, from: Point) => {
    const rest = view.pan(delta);
    onMoved(false);
    const point = isUsable(from) ? view.pointAt(from) : null;
    if (!point || (Math.abs(rest.x) < 0.01 && Math.abs(rest.y) < 0.01)) return;
    const { scale } = view.shown;
    line.push({
      type: "wheel",
      ...point,
      deltaX: -rest.x / scale,
      deltaY: -rest.y / scale,
      modifiers: 0,
    });
  };

  const stopCoast = (): boolean => {
    const wasCoasting = coastFrame !== 0;
    cancelAnimationFrame(coastFrame);
    coastFrame = 0;
    return wasCoasting;
  };

  const coast = (speed: Point, from: Point, startedAt: number) => {
    let at = startedAt;
    let { x, y } = speed;
    const step = (now: number) => {
      const ms = Math.max(now - at, 0);
      at = now;
      const kept = COAST_KEEP_PER_MS ** ms;
      x *= kept;
      y *= kept;
      if (Math.hypot(x, y) < COAST_STOPS_BELOW) {
        coastFrame = 0;
        return;
      }
      travel({ x: x * ms, y: y * ms }, from);
      coastFrame = requestAnimationFrame(step);
    };
    coastFrame = requestAnimationFrame(step);
  };

  const speedOf = (samples: Sample[], now: number, axis: Axis): Point => {
    const recent = samples.filter(({ at }) => now - at <= SPEED_SAMPLE_MS);
    const [first] = recent;
    const last = recent.at(-1);
    if (!first || !last || last.at === first.at) return { x: 0, y: 0 };
    const ms = last.at - first.at;
    return along({ x: (last.x - first.x) / ms, y: (last.y - first.y) / ms }, axis);
  };

  const forgetFirstTap = () => {
    clearTimeout(firstTap?.timer);
    firstTap = null;
  };

  const click = (place: Point) => {
    firstTap = null;
    const point = isUsable(place) ? view.pointAt(place) : null;
    if (!point) {
      onTappedPast();
      return;
    }
    onTapped(point);
    line.push(move(point, 0), leftButton("down", point), leftButton("up", point));
  };

  const toggleZoom = (place: Point) => {
    if (view.isFitted) view.zoom(view.readingScale, place);
    else view.fit();
    onMoved(true);
  };

  const tap = (place: Point) => {
    if (firstTap && distance(firstTap.at, place) <= SECOND_TAP_DISTANCE) {
      forgetFirstTap();
      toggleZoom(place);
      return;
    }
    if (firstTap) {
      const { at } = firstTap;
      forgetFirstTap();
      click(at);
    }
    firstTap = { at: place, timer: setTimeout(() => click(place), SECOND_TAP_MS) };
  };

  const release = () => {
    clearTimeout(holdTimer);
    if (gesture?.kind === "select") {
      const point = view.pointAt(gesture.last);
      if (point) line.push(leftButton("up", point));
    }
    gesture = null;
    mouse.release();
  };

  const startPinch = () => {
    release();
    forgetFirstTap();
    const [one, two] = [...fingers.values()];
    gesture = {
      kind: "pinch",
      middle: { x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 },
      scalePerSpread: view.shown.scale / Math.max(distance(one, two), 1),
    };
  };

  const listen = <Name extends keyof HTMLElementEventMap>(
    name: Name,
    handle: (event: HTMLElementEventMap[Name]) => void,
  ) => stage.addEventListener(name, handle, { signal: listeners.signal, passive: false });

  listen("pointerdown", (event) => {
    event.preventDefault();
    if (fingers.size === 2 || mouse.isHeld) return;
    const place = placeOf(event);
    if (event.pointerType === "mouse" && isUsable(place)) {
      if (fingers.size > 0 || !mouse.press(event)) return;
      stage.setPointerCapture(event.pointerId);
      stopCoast();
      forgetFirstTap();
      clickedAt = event.button === 0 ? place : null;
      return;
    }
    fingers.set(event.pointerId, place);
    stage.setPointerCapture(event.pointerId);
    if (fingers.size === 2) {
      startPinch();
      return;
    }
    gesture = { kind: "press", start: place, isCatch: stopCoast() };
    if (!isUsable(place)) return;
    holdTimer = setTimeout(() => {
      gesture = { kind: "hold", start: place };
      onHeld();
    }, HOLD_MS);
  });

  listen("pointermove", (event) => {
    const place = placeOf(event);
    if (event.pointerType === "mouse" && fingers.size === 0) {
      mouse.move(event);
      if (clickedAt && distance(clickedAt, place) > TAP_DISTANCE) clickedAt = null;
    }
    if (!fingers.has(event.pointerId) || !gesture) return;
    fingers.set(event.pointerId, place);
    if (gesture.kind === "pinch") {
      const [one, two] = [...fingers.values()];
      const middle = { x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 };
      view.zoom(gesture.scalePerSpread * Math.max(distance(one, two), 1), gesture.middle, middle);
      gesture.middle = middle;
      onMoved(false);
      return;
    }
    if (gesture.kind === "press") {
      const { start } = gesture;
      const moved = distance(start, place);
      if (moved <= TAP_DISTANCE) return;
      clearTimeout(holdTimer);
      const way = { x: place.x - start.x, y: place.y - start.y };
      const last = {
        x: start.x + (way.x * TAP_DISTANCE) / moved,
        y: start.y + (way.y * TAP_DISTANCE) / moved,
      };
      gesture = { kind: "drag", start, last, axis: mainAxis(way), samples: [] };
    }
    if (gesture.kind === "drag") {
      const { start, last, axis, samples } = gesture;
      travel(along({ x: place.x - last.x, y: place.y - last.y }, axis), start);
      gesture.last = place;
      samples.push({ ...place, at: event.timeStamp });
      return;
    }
    if (gesture.kind === "hold") {
      const from = distance(gesture.start, place) > TAP_DISTANCE ? view.pointAt(gesture.start) : null;
      if (!from) return;
      line.push(move(from, 0), leftButton("down", from));
      gesture = { kind: "select", last: place };
    }
    if (gesture.kind === "select") {
      gesture.last = place;
      const point = view.pointAt(place);
      if (point) line.push(move(point, 1));
    }
  });

  const liftMouse = (event: PointerEvent, isCancelled: boolean) => {
    if (isCancelled) mouse.release();
    else mouse.lift(event);
    if (mouse.isHeld) return;
    const point = clickedAt && !isCancelled ? view.pointAt(clickedAt) : null;
    clickedAt = null;
    if (point) onTapped(point);
  };

  const lift = (event: PointerEvent, isCancelled: boolean) => {
    if (event.pointerType === "mouse" && mouse.isHeld) {
      liftMouse(event, isCancelled);
      return;
    }
    if (!fingers.delete(event.pointerId) || !gesture) return;
    const ended = gesture;
    const place = placeOf(event);
    if (ended.kind === "pinch") {
      const [rest] = fingers.values();
      gesture = rest ? { kind: "drag", start: rest, last: rest, axis: "both", samples: [] } : null;
      return;
    }
    release();
    if (isCancelled) return;
    switch (ended.kind) {
      case "press":
        if (!ended.isCatch) tap(ended.start);
        return;
      case "drag":
        coast(speedOf(ended.samples, event.timeStamp, ended.axis), ended.start, performance.now());
        return;
      case "hold":
      case "select":
        onMenu(place);
    }
  };

  listen("pointerup", (event) => lift(event, false));
  listen("pointercancel", (event) => lift(event, true));
  listen("pointerleave", (event) => {
    if (event.pointerType === "mouse") mouse.leave();
  });
  listen("contextmenu", (event) => event.preventDefault());
  listen("wheel", (event) => {
    event.preventDefault();
    stopCoast();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? LINE_HEIGHT
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? stage.clientHeight
          : 1;
    travel({ x: -event.deltaX * unit, y: -event.deltaY * unit }, placeOf(event));
  });

  return {
    zoomBy: (factor) => {
      view.zoom(view.shown.scale * factor, view.centre);
      onMoved(true);
    },
    scrollBy: (delta) => {
      stopCoast();
      travel(delta, view.centre);
    },
    release,
    close: () => {
      stopCoast();
      forgetFirstTap();
      release();
      mouse.close();
      listeners.abort();
    },
  };
};
