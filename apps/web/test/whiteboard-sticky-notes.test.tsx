// @vitest-environment happy-dom
import { act, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { Socket } from "socket.io-client";
import { AppsContext, AppsProvider } from "../../../packages/apps-sdk/src/sdk/runtime/AppsProvider";
import { whiteboardApp } from "../../../packages/apps-sdk/src/apps/whiteboard/web/index";
import { getActivePageId, getPageElements } from "../../../packages/apps-sdk/src/apps/whiteboard/core/doc/index";
import type { StickyElement } from "../../../packages/apps-sdk/src/apps/whiteboard/core/model/types";
import { renderCanvas } from "../../../packages/apps-sdk/src/apps/whiteboard/web/renderer/renderCanvas";
import type { AppsContextValue } from "../../../packages/apps-sdk/src/sdk/types";

const LETTER = 10;
const SENTENCE = "Ask the venue about the projector, the spare cable and who has the key for the side door";
const ADDRESS = "https://example.com/a-very-long-address-without-a-single-space-in-it";

const note = (text: string, height = 140): StickyElement => ({
  id: "note", type: "sticky", x: 50, y: 30, width: 180, height, text, color: "#fbbf24", textColor: "#111", fontSize: 18,
});

const drawnLines = (sticky: StickyElement) => {
  const lines: Array<{ text: string; x: number; y: number; squeezedTo?: number }> = [];
  const context = new Proxy({
    canvas: { width: 800, height: 600 },
    measureText: (text: string) => ({ width: text.length * LETTER, fontBoundingBoxAscent: 16, fontBoundingBoxDescent: 5 }),
    fillText: (text: string, x: number, y: number, squeezedTo?: number) => lines.push({ text, x, y, squeezedTo }),
  } as Record<string, unknown>, {
    get: (target, name: string) => target[name] ?? (() => undefined),
  }) as unknown as CanvasRenderingContext2D;
  renderCanvas(context, [sticky], 800, 600);
  return lines;
};

it.each([SENTENCE, ADDRESS, `Agenda\n\n${SENTENCE}`, "会議の前に鍵を借りてプロジェクターを確認する"])("draws all of %j inside the note, at its normal size", (text) => {
  const sticky = note(text, 400);
  const lines = drawnLines(sticky);
  expect(lines.map((line) => line.text).join("").replaceAll(" ", "")).toBe(text.replace(/\s/g, ""));
  for (const line of lines) {
    expect(line.squeezedTo).toBeUndefined();
    expect(line.x + line.text.trimEnd().length * LETTER).toBeLessThanOrEqual(sticky.x + sticky.width);
    expect(line.y).toBeLessThan(sticky.y + sticky.height);
  }
});

it("keeps words whole and the writer's own line breaks", () => {
  expect(drawnLines(note("Buy milk\n\nCall the caterer again")).map((line) => line.text.trim())).toEqual(["Buy milk", "", "Call the caterer", "again"]);
});

let root: Root;
let container: HTMLDivElement;
let ctx: AppsContextValue;

const socket = {
  connected: true,
  on: () => undefined,
  off: () => undefined,
  emit: (event: string, payload?: unknown, ack?: (response: unknown) => void) => {
    if (event === "apps:getState" && typeof payload === "function") payload({ activeAppId: "whiteboard", locked: false });
    if (event === "apps:yjs:sync" && ack) {
      const empty = new Y.Doc();
      ack({ syncMessage: Y.encodeStateAsUpdate(empty), stateVector: Y.encodeStateVector(empty) });
    }
  },
} as unknown as Socket;

function Board() {
  ctx = useContext(AppsContext)!;
  const Whiteboard = whiteboardApp.web!;
  return ctx.state.activeAppId === "whiteboard" ? <Whiteboard /> : null;
}

const wait = (milliseconds: number) => act(() => new Promise((resolve) => setTimeout(resolve, milliseconds)));
const press = (key: string, more: KeyboardEventInit = {}) =>
  act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...more })));
const notes = () => {
  const doc = ctx.getDoc("whiteboard");
  return getPageElements(doc, getActivePageId(doc)!).filter((element) => element.type === "sticky");
};

const writeNote = async (text: string) => {
  const canvas = [...container.querySelectorAll("canvas")].find((candidate) => candidate.onpointerdown !== undefined)!;
  canvas.setPointerCapture ??= () => undefined;
  canvas.releasePointerCapture ??= () => undefined;
  await press("9", { code: "Digit9" });
  await act(async () => {
    for (const type of ["pointerdown", "pointerup"]) {
      canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 30, clientY: 30, pointerId: 1, button: 0 }));
    }
  });
  await wait(450);
  const editor = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, text);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait(450);
  await act(async () => void editor.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(container.querySelector("textarea")).toBeNull();
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <AppsProvider socket={socket} apps={[whiteboardApp]} isAdmin>
        <Board />
      </AppsProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("makes the note tall enough for everything written in it", async () => {
  await writeNote(SENTENCE.repeat(3));
  const [written] = notes();
  const lines = drawnLines(written);
  expect(lines.length).toBeGreaterThan(6);
  expect(lines.at(-1)!.y).toBeLessThan(written.y + written.height);
});

it("takes the text back with the first Undo after clicking away", async () => {
  await writeNote("Order lunch");
  expect(notes().map(({ text }) => text)).toEqual(["Order lunch"]);
  await press("z", { ctrlKey: true });
  expect(notes().map(({ text }) => text)).toEqual([""]);
});
