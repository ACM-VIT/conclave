// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useViewport, type ViewportControls } from "../../../packages/apps-sdk/src/apps/whiteboard/shared/hooks/useViewport";

const WIDE = 1200;
const WITH_A_PANEL = 840;

let root: Root;
let container: HTMLDivElement;
let board: ViewportControls;
let reportSize: () => void;

function Board() {
  const ref = useRef<HTMLDivElement>(null);
  board = useViewport(ref);
  return <div ref={ref} />;
}

const resizeTo = (...widths: number[]) =>
  act(async () => {
    for (const width of widths) {
      Object.defineProperty(container.firstElementChild!, "clientWidth", { configurable: true, value: width });
      reportSize();
    }
    await vi.advanceTimersByTimeAsync(100);
  });
const shownAt = (x: number, y: number) => ({
  x: x * board.viewport.scale + board.viewport.translateX,
  y: y * board.viewport.scale + board.viewport.translateY,
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) {
      reportSize = callback;
    }
    observe() {}
    disconnect() {}
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Board />));
  await resizeTo(WIDE);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps what was at the right edge in view when a panel opens, and puts it back when the panel closes", async () => {
  await act(async () => board.zoomAt(300, 200, 1.5));
  const note = board.screenToCanvas(WIDE - 20, 400);
  await resizeTo(WITH_A_PANEL);
  expect(shownAt(note.x, note.y).x).toBeLessThan(WITH_A_PANEL);
  await resizeTo(WIDE);
  expect(shownAt(note.x, note.y).x).toBeCloseTo(WIDE - 20);
  expect(shownAt(note.x, note.y).y).toBeCloseTo(400);
});

it("stays at full size when the layout overshoots for a moment", async () => {
  await resizeTo(WITH_A_PANEL);
  await resizeTo(WIDE + 16, WIDE);
  expect(board.viewport.scale).toBe(1);
});

it("moves the board with the hand while a panel is open", async () => {
  await resizeTo(WITH_A_PANEL);
  const before = shownAt(500, 300);
  await act(async () => board.panBy(40, -25));
  expect(shownAt(500, 300).x - before.x).toBeCloseTo(40);
  expect(shownAt(500, 300).y - before.y).toBeCloseTo(-25);
});

it("leaves the board still under the pen until the stroke ends", async () => {
  const pen = (type: string) =>
    act(async () => {
      container.firstElementChild!.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }));
      await vi.advanceTimersByTimeAsync(100);
    });
  const before = shownAt(500, 300);
  await pen("pointerdown");
  await resizeTo(WITH_A_PANEL);
  expect(shownAt(500, 300)).toEqual(before);
  await pen("pointerup");
  expect(board.viewport.scale).toBeCloseTo(WITH_A_PANEL / WIDE);
});

it("never zooms out on Zoom in after a panel closes at the largest zoom", async () => {
  const zoomIn = () => act(async () => board.zoomAt(300, 200, 1.5));
  await resizeTo(WITH_A_PANEL);
  for (let press = 0; press < 8; press += 1) await zoomIn();
  await resizeTo(WIDE);
  const before = board.viewport.scale;
  await zoomIn();
  expect(before).toBeCloseTo(5);
  expect(board.viewport.scale).toBeGreaterThanOrEqual(before);
});
