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
import type { ShapeElement } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/types";

const box: ShapeElement = {
  id: "box",
  type: "shape",
  shape: "rect",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  strokeColor: "#fff",
  strokeWidth: 2,
};

const exchange = (a: Y.Doc, b: Y.Doc) => {
  const [fromA, fromB] = [Y.encodeStateAsUpdate(a), Y.encodeStateAsUpdate(b)];
  Y.applyUpdate(a, fromB);
  Y.applyUpdate(b, fromA);
};

const twoPeopleMoveOneBox = () => {
  const alice = new Y.Doc();
  const bob = new Y.Doc();
  ensureDefaultPage(alice);
  addElement(alice, PAGE, box);
  exchange(alice, bob);
  updateElement(alice, PAGE, { ...box, x: 300 });
  updateElement(bob, PAGE, { ...box, y: 300 });
  exchange(alice, bob);
  return { alice, bob };
};

it("shows one copy of a shape two people moved at the same moment", () => {
  const { alice, bob } = twoPeopleMoveOneBox();
  expect(getPageElements(alice, PAGE)).toHaveLength(1);
  expect(getPageElements(bob, PAGE)).toEqual(getPageElements(alice, PAGE));
});

it("shows the later of the two copies", () => {
  const { alice } = twoPeopleMoveOneBox();
  expect(getPageElements(alice, PAGE)[0]).toEqual(getPageElementsArray(alice, PAGE)!.get(1));
});

it("keeps a shape in its place in the drawing order when it changes", () => {
  const doc = new Y.Doc();
  ensureDefaultPage(doc);
  for (const id of ["back", "middle", "front"]) addElement(doc, PAGE, { ...box, id });
  updateElement(doc, PAGE, { ...box, id: "back", x: 50 });
  expect(getPageElements(doc, PAGE).map(({ id }) => id)).toEqual(["back", "middle", "front"]);
});

it("deletes that shape in one go", () => {
  const { alice, bob } = twoPeopleMoveOneBox();
  removeElement(alice, PAGE, "box");
  exchange(alice, bob);
  expect(getPageElements(alice, PAGE)).toEqual([]);
  expect(getPageElements(bob, PAGE)).toEqual([]);
});

it("drops the other copy for good when the shape moves again", () => {
  const { alice, bob } = twoPeopleMoveOneBox();
  expect(getPageElementsArray(alice, PAGE)).toHaveLength(2);
  updateElement(alice, PAGE, { ...box, x: 500 });
  exchange(alice, bob);
  expect(getPageElementsArray(bob, PAGE)?.toArray()).toEqual([{ ...box, x: 500 }]);
});
