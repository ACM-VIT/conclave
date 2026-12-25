import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addElement,
  DEFAULT_WHITEBOARD_PAGE_ID as PAGE,
  ensureDefaultPage,
  getPageElements,
  getWhiteboardRoot,
  removeElement,
  updateElement,
} from "../../../packages/apps-sdk/src/apps/whiteboard/core/doc/index";
import { hitTestElement, type Bounds } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/geometry";
import type { ArrowElement, ShapeElement, WhiteboardElement } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/types";
import { ARROW_SNAP_GAP, getArrowEnds, moveArrowEnd } from "../../../packages/apps-sdk/src/apps/whiteboard/core/tools/arrowSnap";
import { ToolEngine, type ToolKind } from "../../../packages/apps-sdk/src/apps/whiteboard/core/tools/engine";

type XY = [number, number];

const settings = { strokeColor: "#fff", fillColor: "transparent", strokeWidth: 2, textColor: "#fff", fontSize: 18, stickyColor: "#fd6" };

const box = (id: string, bounds: Bounds): ShapeElement => ({
  id, type: "shape", shape: "rect", ...bounds, strokeColor: "#fff", strokeWidth: 2,
});
const left = box("left", { x: 0, y: 0, width: 100, height: 100 });
const right = box("right", { x: 400, y: 0, width: 100, height: 100 });

let doc: Y.Doc;

const drag = (on: Y.Doc, tool: ToolKind, from: XY, ...to: XY[]) => {
  const engine = new ToolEngine(on, PAGE, tool, settings);
  engine.onPointerDown({ x: from[0], y: from[1] });
  for (const [x, y] of to) engine.onPointerMove({ x, y });
  engine.onPointerUp();
};

const find = (id: string, on = doc) => getPageElements(on, PAGE).find((element) => element.id === id);
const arrowOn = (on: Y.Doc) =>
  getPageElements(on, PAGE).find((element) => element.type === "shape" && element.shape === "arrow") as ArrowElement;
const drawnEnds = (on = doc): { start: XY; end: XY } => {
  const { start, end } = getArrowEnds(arrowOn(on));
  const round = ({ x, y }: { x: number; y: number }): XY => [Math.round(x), Math.round(y)];
  return { start: round(start), end: round(end) };
};
const change = (id: string, patch: Partial<ShapeElement>, on = doc) =>
  updateElement(on, PAGE, { ...find(id, on), ...patch } as WhiteboardElement);
const exchange = (a: Y.Doc, b: Y.Doc) => {
  const [fromA, fromB] = [Y.encodeStateAsUpdate(a), Y.encodeStateAsUpdate(b)];
  Y.applyUpdate(a, fromB, "remote");
  Y.applyUpdate(b, fromA, "remote");
};

const attached = { start: [100 + ARROW_SNAP_GAP, 50] as XY, end: [400 - ARROW_SNAP_GAP, 50] as XY };

beforeEach(() => {
  doc = new Y.Doc();
  ensureDefaultPage(doc);
  addElement(doc, PAGE, left);
  addElement(doc, PAGE, right);
  drag(doc, "arrow", [50, 50], [200, 60], [450, 50]);
});

describe("an arrow drawn between two shapes", () => {
  it("follows a shape that is dragged", () => {
    expect(drawnEnds()).toEqual(attached);
    drag(doc, "select", [450, 20], [450, 220], [450, 420]);
    const { start, end } = drawnEnds();
    expect(find("right")).toMatchObject({ x: 400, y: 400 });
    const gap = ARROW_SNAP_GAP * Math.SQRT1_2;
    expect(start).toEqual([Math.round(100 + gap), Math.round(100 + gap)]);
    expect(end).toEqual([Math.round(400 - gap), Math.round(400 - gap)]);
  });

  it("follows a shape that is resized", () => {
    change("left", { width: 200, height: 100 });
    expect(drawnEnds()).toEqual({ ...attached, start: [200 + ARROW_SNAP_GAP, 50] });
  });

  it("stays on the outline of a shape that is turned", () => {
    change("right", { rotation: Math.PI / 4 });
    const halfDiagonal = Math.hypot(50, 50);
    expect(drawnEnds()).toEqual({ ...attached, end: [Math.round(450 - halfDiagonal - ARROW_SNAP_GAP), 50] });
  });

  it("keeps pointing from the first shape to the second when they overlap", () => {
    change("right", { x: 60 });
    expect(drawnEnds()).toEqual({ start: [50, 50], end: [110, 50] });
    change("right", { x: 400 });
    expect(drawnEnds()).toEqual(attached);
  });

  it("is hit where it is drawn, not where it was", () => {
    change("left", { y: 600 });
    change("right", { y: 600 });
    expect(hitTestElement(arrowOn(doc), { x: 250, y: 650 })).toBe(true);
    expect(hitTestElement(arrowOn(doc), { x: 250, y: 50 })).toBe(false);
    drag(doc, "eraser", [250, 650]);
    expect(arrowOn(doc)).toBeUndefined();
  });

  it("keeps its last place when a shape is erased, and follows the other one", () => {
    change("right", { y: 300 });
    change("left", { x: -100 });
    const before = drawnEnds();
    drag(doc, "eraser", [430, 330]);
    expect(find("right")).toBeUndefined();
    expect(drawnEnds()).toEqual(before);

    change("left", { x: 0 });
    expect(drawnEnds().end).toEqual(before.end);
    expect(drawnEnds().start).not.toEqual(before.start);
  });

  it("keeps its last place when one of two overlapping shapes is deleted", () => {
    change("right", { x: 60 });
    const before = drawnEnds();
    removeElement(doc, PAGE, "right");
    expect(drawnEnds()).toEqual(before);
  });

  it("undoes and redoes a move and a deletion together with the arrow", () => {
    const undo = new Y.UndoManager(getWhiteboardRoot(doc), { captureTimeout: 0 });
    change("right", { y: 300 });
    const moved = drawnEnds();
    removeElement(doc, PAGE, "right");
    undo.undo();
    expect(drawnEnds()).toEqual(moved);
    change("right", { y: 500 });
    expect(drawnEnds()).not.toEqual(moved);
    undo.undo();
    undo.undo();
    expect(drawnEnds()).toEqual(attached);
    undo.redo();
    expect(drawnEnds()).toEqual(moved);
  });
});

it("follows a shape attached only to the arrow's head", () => {
  removeElement(doc, PAGE, arrowOn(doc).id);
  drag(doc, "arrow", [250, 300], [450, 50]);
  change("right", { x: 200, y: 600 });
  expect(drawnEnds()).toEqual({ start: [250, 300], end: [250, 600 - ARROW_SNAP_GAP] });
});

it("keeps the far end of a turned arrow in place when the other end moves", () => {
  removeElement(doc, PAGE, arrowOn(doc).id);
  drag(doc, "arrow", [200, 300], [300, 300]);
  updateElement(doc, PAGE, { ...arrowOn(doc), rotation: Math.PI / 2 });
  updateElement(doc, PAGE, moveArrowEnd(arrowOn(doc), "end", { x: 350, y: 400 }, getPageElements(doc, PAGE)));
  expect(drawnEnds()).toEqual({ start: [250, 250], end: [350, 400] });
});

describe("taking an attached arrow off its shapes", () => {
  it("ignores a small slip and lets go on a real drag", () => {
    const stored = Y.encodeStateVector(doc);
    drag(doc, "select", [250, 50], [255, 54]);
    expect(Y.encodeStateVector(doc)).toEqual(stored);

    drag(doc, "select", [250, 50], [255, 54], [250, 250]);
    const free = { start: [106, 250], end: [394, 250] };
    expect(drawnEnds()).toEqual(free);
    change("left", { x: -300 });
    expect(drawnEnds()).toEqual(free);
  });

  it("goes back onto its shapes when the drag returns to where it began", () => {
    drag(doc, "select", [250, 50], [250, 250], [255, 54]);
    expect(drawnEnds()).toEqual(attached);
    change("right", { x: 600 });
    expect(drawnEnds().end).toEqual([600 - ARROW_SNAP_GAP, 50]);
  });

  it("moves one end away and leaves the other attached", () => {
    updateElement(doc, PAGE, moveArrowEnd(arrowOn(doc), "end", { x: 250, y: 300 }, getPageElements(doc, PAGE)));
    expect(drawnEnds().end).toEqual([250, 300]);
    change("right", { x: 700 });
    expect(drawnEnds().end).toEqual([250, 300]);
    change("left", { x: 200 });
    expect(drawnEnds()).toEqual({ start: [250, 106], end: [250, 300] });
  });

  it("attaches an end that is dropped on another shape", () => {
    addElement(doc, PAGE, box("below", { x: 0, y: 400, width: 100, height: 100 }));
    updateElement(doc, PAGE, moveArrowEnd(arrowOn(doc), "end", { x: 60, y: 420 }, getPageElements(doc, PAGE)));
    expect(drawnEnds()).toEqual({ start: [50, 106], end: [50, 394] });
    change("below", { y: 600 });
    expect(drawnEnds().end).toEqual([50, 594]);
  });

  it("attaches an end to a shape that almost touches the other one", () => {
    addElement(doc, PAGE, box("near", { x: 102, y: 0, width: 100, height: 100 }));
    updateElement(doc, PAGE, moveArrowEnd(arrowOn(doc), "end", { x: 150, y: 50 }, getPageElements(doc, PAGE)));
    change("near", { x: 600 });
    expect(drawnEnds()).toEqual({ start: attached.start, end: [600 - ARROW_SNAP_GAP, 50] });
  });

  it("never attaches both ends to one shape", () => {
    updateElement(doc, PAGE, moveArrowEnd(arrowOn(doc), "end", { x: 80, y: 50 }, getPageElements(doc, PAGE)));
    expect(drawnEnds()).toEqual({ start: [50, 50], end: [80, 50] });
  });
});

it("moves an arrow freely once the shape it was attached to is gone", () => {
  const author = new Y.Doc();
  ensureDefaultPage(author);
  const undo = new Y.UndoManager(getWhiteboardRoot(author), { captureTimeout: 0 });
  addElement(author, PAGE, right);
  const guest = new Y.Doc();
  exchange(author, guest);
  drag(guest, "arrow", [100, 50], [450, 50]);
  exchange(author, guest);
  undo.undo();
  exchange(author, guest);
  expect(getPageElements(guest, PAGE)).toHaveLength(1);
  const { start, end } = drawnEnds(guest);

  drag(guest, "select", [200, 50], [205, 53]);
  expect(drawnEnds(guest)).toEqual({ start: [start[0] + 5, start[1] + 3], end: [end[0] + 5, end[1] + 3] });
});

it("leaves an arrow saved without an attachment where it was drawn", () => {
  removeElement(doc, PAGE, arrowOn(doc).id);
  const old: ArrowElement = {
    id: "old", type: "shape", shape: "arrow", x: 106, y: 50, width: 288, height: 0, strokeColor: "#fff", strokeWidth: 2,
  };
  addElement(doc, PAGE, old);
  change("right", { y: 300 });
  expect(find("old")).toEqual(old);
});

describe("two people on one board", () => {
  let other: Y.Doc;

  beforeEach(() => {
    other = new Y.Doc();
    exchange(doc, other);
  });

  const expectSamePicture = () => {
    exchange(doc, other);
    expect(getPageElements(other, PAGE)).toEqual(getPageElements(doc, PAGE));
  };

  it("draws the arrow between both new places when each moves one shape", () => {
    change("left", { y: 300 }, doc);
    change("right", { y: 300 }, other);
    expectSamePicture();
    expect(drawnEnds()).toEqual({ start: [106, 350], end: [394, 350] });
  });

  it("keeps one arrow when each deletes one of its shapes", () => {
    removeElement(doc, PAGE, "left");
    removeElement(other, PAGE, "right");
    expectSamePicture();
    expect(getPageElements(doc, PAGE)).toHaveLength(1);
    expect(drawnEnds()).toEqual(attached);
  });

  it("keeps an arrow attached to a shape that was deleted at the same moment", () => {
    removeElement(doc, PAGE, arrowOn(doc).id);
    exchange(doc, other);
    removeElement(doc, PAGE, "right");
    drag(other, "arrow", [50, 50], [450, 50]);
    expectSamePicture();
    expect(drawnEnds()).toEqual(attached);
  });
});
