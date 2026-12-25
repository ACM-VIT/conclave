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
  updateElement,
} from "../../../packages/apps-sdk/src/apps/whiteboard/core/doc/index";
import type { ArrowElement, ShapeElement } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/types";
import { getArrowEnds } from "../../../packages/apps-sdk/src/apps/whiteboard/core/tools/arrowSnap";
import { DEFAULT_TOOL_SETTINGS } from "../../../packages/apps-sdk/src/apps/whiteboard/shared/constants/tools";
import { WhiteboardCanvas } from "../../../packages/apps-sdk/src/apps/whiteboard/web/components/WhiteboardCanvas";

const box = (id: string, x: number): ShapeElement => ({
  id, type: "shape", shape: "rect", x, y: 0, width: 100, height: 100, strokeColor: "#fff", strokeWidth: 2,
});
const arrow: ArrowElement = {
  id: "arrow", type: "shape", shape: "arrow", x: 106, y: 50, width: 288, height: 0,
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
  await act(async () => {
    root.render(
      <WhiteboardCanvas
        doc={doc}
        awareness={awareness}
        pageId={PAGE}
        tool="select"
        settings={DEFAULT_TOOL_SETTINGS}
        locked={false}
        viewport={{ translateX: 0, translateY: 0, scale: 1 }}
      />,
    );
    await vi.advanceTimersByTimeAsync(32);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  awareness.destroy();
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("drags one end of a selected arrow off its shape and leaves the other end attached", async () => {
  await pointer("pointerdown", 250, 50);
  await pointer("pointerup", 250, 50);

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
