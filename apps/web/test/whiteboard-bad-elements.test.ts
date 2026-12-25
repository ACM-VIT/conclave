import { expect, it } from "vitest";
import * as Y from "yjs";
import {
  addElement,
  DEFAULT_WHITEBOARD_PAGE_ID as PAGE,
  ensureDefaultPage,
  getPageElements,
  getPageElementsArray,
  removeElement,
  updateElement,
} from "../../../packages/apps-sdk/src/apps/whiteboard/core/doc/index";
import { hitTestElement } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/geometry";
import type { WhiteboardElement } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/types";
import { renderCanvas } from "../../../packages/apps-sdk/src/apps/whiteboard/web/renderer/renderCanvas";

const outline = { strokeColor: "#fff", strokeWidth: 2 };
const box: WhiteboardElement = { id: "box", type: "shape", shape: "rect", x: 0, y: 0, width: 100, height: 100, ...outline };
const arrowTo = (endTargetId: string): WhiteboardElement => ({
  id: "arrow", type: "shape", shape: "arrow", x: 300, y: 50, width: -194, height: 0, ...outline, endTargetId,
});

const onePlainOfEach: WhiteboardElement[] = [
  box,
  { id: "ellipse", type: "shape", shape: "ellipse", x: 0, y: 0, width: -50, height: 50, fillColor: "transparent", ...outline },
  { id: "stroke", type: "stroke", tool: "highlighter", points: [{ x: 1, y: 1, pressure: undefined }, { x: 2, y: 2, pressure: 0.5 }], color: "#fff", width: 4, opacity: 0.4 },
  { id: "text", type: "text", x: 5, y: 5, text: "", color: "#fff", fontSize: 18, rotation: 1 },
  { id: "sticky", type: "sticky", x: 5, y: 5, width: 180, height: 140, text: "note", color: "#fd6", textColor: "#111", fontSize: 18 },
  { id: "image", type: "image", x: 5, y: 5, width: 40, height: 40, src: "data:image/png;base64,AA==" },
];

const canvas = () =>
  new Proxy({ canvas: { width: 100, height: 100 } } as Record<string, unknown>, {
    get: (target, name: string) => target[name] ?? (() => undefined),
  }) as unknown as CanvasRenderingContext2D;

const boardWith = (...elements: unknown[]) => {
  const doc = new Y.Doc();
  ensureDefaultPage(doc);
  addElement(doc, PAGE, box);
  getPageElementsArray(doc, PAGE)!.push(elements as WhiteboardElement[]);
  return doc;
};

it("shows every kind of element the board can write", () => {
  const doc = boardWith(...onePlainOfEach.slice(1));
  expect(getPageElements(doc, PAGE)).toEqual(onePlainOfEach);
});

it.each<[string, unknown]>([
  ["nothing", null],
  ["a word", "bad"],
  ["an unknown kind", { id: "bad", type: "video", x: 0, y: 0 }],
  ["no id", { ...box, id: undefined }],
  ["a text without its text", { id: "bad", type: "text", x: 0, y: 0, color: "#fff", fontSize: 18 }],
  ["a sticky note without its text", { id: "bad", type: "sticky", x: 0, y: 0, width: 9, height: 9, color: "#fff", textColor: "#111", fontSize: 18 }],
  ["a stroke without points", { id: "bad", type: "stroke", tool: "pen", color: "#fff", width: 2 }],
  ["a stroke with an empty point", { id: "bad", type: "stroke", tool: "pen", points: [null], color: "#fff", width: 2 }],
  ["a stroke with too many points to measure", { id: "bad", type: "stroke", tool: "pen", points: Array.from({ length: 200_000 }, () => ({ x: 1, y: 1 })), color: "#fff", width: 2 }],
  ["a word for a place", { ...box, id: "bad", x: "left" }],
  ["an endless ellipse", { ...box, id: "bad", shape: "ellipse", width: 1e308 }],
  ["a place that is not a number", { ...box, id: "bad", x: Number.NaN }],
])("keeps the board working when someone writes %s", (_name, bad) => {
  const doc = boardWith(bad, arrowTo("bad"));

  const elements = getPageElements(doc, PAGE);
  expect(elements.map(({ id }) => id)).toEqual(["box", "arrow"]);
  expect(elements[1]).toMatchObject({ x: 300, y: 50, width: -194, height: 0 });
  expect(elements.map((element) => hitTestElement(element, { x: 50, y: 50 }))).toEqual([true, false]);
  renderCanvas(canvas(), elements, 10, 10);

  updateElement(doc, PAGE, { ...box, x: 20 });
  removeElement(doc, PAGE, "arrow");
  expect(getPageElements(doc, PAGE)).toEqual([{ ...box, x: 20 }]);
});
