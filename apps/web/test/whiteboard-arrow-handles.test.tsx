// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import {
  addElement,
  DEFAULT_WHITEBOARD_PAGE_ID as PAGE,
  ensureDefaultPage,
  getPageElements,
  getPageElementsArray,
  updateElement,
} from "../../../packages/apps-sdk/src/apps/whiteboard/core/doc/index";
import type { ArrowElement, ShapeElement } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/types";
import { getArrowEnds } from "../../../packages/apps-sdk/src/apps/whiteboard/core/tools/arrowSnap";
import type { ToolKind } from "../../../packages/apps-sdk/src/apps/whiteboard/core/tools/engine";
import { DEFAULT_TOOL_SETTINGS } from "../../../packages/apps-sdk/src/apps/whiteboard/shared/constants/tools";
import { WhiteboardCanvas } from "../../../packages/apps-sdk/src/apps/whiteboard/web/components/WhiteboardCanvas";

const box = (id: string, x: number): ShapeElement => ({
  id, type: "shape", shape: "rect", x, y: 0, width: 100, height: 100, strokeColor: "#fff", strokeWidth: 2,
});
const arrow: ArrowElement = {
  id: "arrow", type: "shape", shape: "arrow", x: 0, y: 300, width: 20, height: 40,
  strokeColor: "#fff", strokeWidth: 2, startTargetId: "left", endTargetId: "right",
};

let root: Root;
let container: HTMLDivElement;
let doc: Y.Doc;
let awareness: Awareness;

const pointer = async (type: string, x: number, y: number) => {
  const canvas = container.querySelector("canvas")!;
  canvas.setPointerCapture ??= () => undefined;
  canvas.releasePointerCapture ??= () => undefined;
  await act(async () => {
    canvas.dispatchEvent(
      new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, buttons: type === "pointerup" ? 0 : 1 }),
    );
    await vi.advanceTimersByTimeAsync(32);
  });
};

const ends = () => getArrowEnds(getPageElements(doc, PAGE).find(({ id }) => id === "arrow") as ArrowElement);

const redraw = () => act(async () => { await vi.advanceTimersByTimeAsync(32); });

const click = async (x: number, y: number) => {
  await pointer("pointerdown", x, y);
  await pointer("pointerup", x, y);
};

const handles = () =>
  [...container.querySelectorAll<HTMLElement>("div")]
    .filter(({ style }) => style.width === "7px")
    .map(({ style, parentElement }) => {
      const edge = (name: "left" | "top") =>
        Number.parseFloat(parentElement!.style[name]) + 1.5 + Number.parseFloat(style[name]) + 3.5;
      return { x: Math.round(edge("left")), y: Math.round(edge("top")) };
    });
const rotateHandle = () => container.querySelector('[title^="Rotation"]');

const render = (tool: ToolKind) =>
  act(async () => {
    root.render(
      <WhiteboardCanvas
        doc={doc}
        awareness={awareness}
        pageId={PAGE}
        tool={tool}
        settings={DEFAULT_TOOL_SETTINGS}
        locked={false}
        viewport={{ translateX: 0, translateY: 0, scale: 1 }}
      />,
    );
    await vi.advanceTimersByTimeAsync(32);
  });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  doc = new Y.Doc();
  awareness = new Awareness(doc);
  ensureDefaultPage(doc);
  for (const element of [box("left", 0), box("right", 400), arrow]) addElement(doc, PAGE, element);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await render("select");
});

afterEach(async () => {
  await act(async () => root.unmount());
  awareness.destroy();
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("drags one end of a selected arrow off its shape and leaves the other end attached", async () => {
  await click(250, 50);

  await pointer("pointerdown", 394, 50);
  await pointer("pointermove", 300, 250);
  await pointer("pointerup", 300, 250);
  expect(ends().end).toEqual({ x: 300, y: 250 });

  updateElement(doc, PAGE, { ...box("right", 400), y: 300 });
  expect(ends().end).toEqual({ x: 300, y: 250 });
  updateElement(doc, PAGE, { ...box("left", 250) });
  expect(ends().start.x).toBeCloseTo(300);
  expect(ends().start.y).toBeCloseTo(106);
});

it("drags the start of an arrow off its shape too", async () => {
  await click(250, 50);
  await pointer("pointerdown", 106, 50);
  await pointer("pointermove", 200, 250);
  await pointer("pointerup", 200, 250);
  expect(ends().start).toEqual({ x: 200, y: 250 });
  updateElement(doc, PAGE, { ...box("left", 0), y: 300 });
  updateElement(doc, PAGE, { ...box("right", 400), y: 200 });
  expect(ends()).toEqual({ start: { x: 200, y: 250 }, end: { x: 394, y: 250 } });
});

it("moves an arrow without stretching it when a corner that is no end is dragged", async () => {
  await click(250, 50);
  await pointer("pointerdown", 394, 50);
  await pointer("pointermove", 300, 250);
  await pointer("pointerup", 300, 250);
  const before = ends();

  await pointer("pointerdown", 300, before.start.y);
  await pointer("pointermove", 340, before.start.y - 40);
  await pointer("pointerup", 340, before.start.y - 40);
  const after = ends();
  expect(after.end).toEqual({ x: 340, y: 210 });
  expect(after.end.x - after.start.x).toBeCloseTo(before.end.x - before.start.x);
  expect(after.end.y - after.start.y).toBeCloseTo(before.end.y - before.start.y);
});

it("shows a handle on each end of an attached arrow and no way to turn it", async () => {
  await click(250, 50);
  expect(handles()).toEqual([{ x: 106, y: 50 }, { x: 394, y: 50 }]);
  expect(rotateHandle()).toBeNull();

  await click(450, 90);
  expect(rotateHandle()).not.toBeNull();
});

it("lets an arrow turn again once its shapes are gone", async () => {
  await click(250, 50);
  const elements = getPageElementsArray(doc, PAGE)!;
  elements.delete(0, 2);
  await redraw();
  expect(handles()).toEqual([{ x: 0, y: 300 }, { x: 20, y: 340 }]);
  expect(rotateHandle()).not.toBeNull();
});

it("grabs the start of an arrow so short that both ends are within reach", async () => {
  updateElement(doc, PAGE, { ...arrow, x: 200, y: 400, width: 6, height: 0, startTargetId: undefined, endTargetId: undefined });
  await redraw();
  await click(203, 400);
  await pointer("pointerdown", 200, 400);
  await pointer("pointermove", 150, 450);
  await pointer("pointerup", 150, 450);
  expect(ends()).toEqual({ start: { x: 150, y: 450 }, end: { x: 206, y: 400 } });
});

it.each<[string, [number, number], [number, number]]>([
  ["an arrow end", [250, 50], [394, 50]],
  ["a corner of a shape", [450, 50], [500, 100]],
  ["the turning handle of a shape", [450, 50], [450, -26]],
])("draws instead of changing %s after the tool changed during the drag", async (_name, select, grab) => {
  await click(...select);
  await pointer("pointerdown", ...grab);
  await render("pan");
  await pointer("pointerup", ...grab);
  await render("pen");
  const before = getPageElements(doc, PAGE);

  await pointer("pointerdown", 600, 300);
  await pointer("pointermove", 700, 400);
  await pointer("pointerup", 700, 400);
  const after = getPageElements(doc, PAGE);
  expect(after.slice(0, 3)).toEqual(before);
  expect(after.slice(3)).toMatchObject([{ type: "stroke" }]);
});
