// @vitest-environment happy-dom
import {
  sharedBrowserInputs,
  type SharedBrowserAction,
  type SharedBrowserInput,
} from "@conclave/meeting-core/shared-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { siteOf } from "../src/app/lib/shared-browser/address";
import { attachPageInput } from "../src/app/lib/shared-browser/page-input";

const PAGE = { width: 1600, height: 800 };
const STAGE = { left: 100, top: 50, width: 800, height: 500 };

let surface: HTMLDivElement;
let keyboard: HTMLTextAreaElement;
let sent: SharedBrowserInput[];
let batches: SharedBrowserInput[][];
let controls: SharedBrowserAction[];
let clipboard: string[];
let detach: () => void;

const attach = (isMac = true) => {
  detach = attachPageInput({
    surface,
    keyboard,
    isMac,
    pageSize: () => PAGE,
    send: (inputs) => {
      batches.push(sharedBrowserInputs.parse(inputs));
      sent.push(...inputs);
    },
    control: (action) => controls.push(action),
    copy: async () => "the selection",
    writeClipboard: async (text) => {
      clipboard.push(await text);
    },
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  batches = [];
  controls = [];
  clipboard = [];
  surface = document.createElement("div");
  keyboard = document.createElement("textarea");
  surface.append(keyboard);
  document.body.append(surface);
  surface.setPointerCapture = () => undefined;
  surface.getBoundingClientRect = () => new DOMRect(STAGE.left, STAGE.top, STAGE.width, STAGE.height);
  attach();
});

afterEach(() => {
  detach();
  surface.remove();
  vi.useRealTimers();
});

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  surface.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      pointerId: 1,
      pointerType: "mouse",
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
const clickAt = (x: number, y: number) => {
  pointer("pointerdown", x, y, { button: 0, buttons: 1 });
  pointer("pointerup", x, y, { button: 0, buttons: 0 });
};
const wheelAt = (x: number, y: number, init: { deltaY: number; deltaMode?: number; ctrlKey?: boolean }) => {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true });
  const details = { clientX: x, clientY: y, deltaX: 0, deltaMode: 0, ctrlKey: false, ...init };
  for (const [name, value] of Object.entries(details)) Object.defineProperty(event, name, { value });
  surface.dispatchEvent(event);
  return event;
};
const key = (type: "keydown" | "keyup", name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent(type, { key: name, code: `Key-${name}`, bubbles: true, cancelable: true, ...init });
  keyboard.dispatchEvent(event);
  return event;
};
const settle = () => vi.advanceTimersByTimeAsync(20);

describe("where the pointer is", () => {
  const spots = () => sent.map((input) => ("x" in input ? input.x : input.type));

  it("is told at once and then at most twenty times a second", async () => {
    pointer("pointermove", 200, 300);
    await vi.advanceTimersByTimeAsync(1);
    expect(spots()).toEqual([200]);
    for (let step = 1; step <= 100; step += 1) {
      pointer("pointermove", 200 + step, 300);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(batches.length).toBeLessThanOrEqual(21);
    await vi.advanceTimersByTimeAsync(50);
    expect(spots().at(-1)).toBe(400);
  });

  it("does not hold back a drag", async () => {
    pointer("pointerdown", 200, 300, { button: 0, buttons: 1 });
    pointer("pointermove", 210, 300, { buttons: 1 });
    await vi.advanceTimersByTimeAsync(20);
    expect(spots()).toEqual([200, 220]);
  });

  it("is over when the pointer leaves the page, once", async () => {
    pointer("pointermove", 200, 300);
    pointer("pointermove", 200, 60);
    pointer("pointermove", 210, 60);
    pointer("pointerleave", 210, 40);
    expect(spots()).toEqual([200, "leave"]);

    pointer("pointermove", 200, 300);
    pointer("pointerleave", 90, 300);
    expect(spots()).toEqual([200, "leave", 200, "leave"]);
  });

  it("stays with a drag that goes off the page until the button is up", () => {
    pointer("pointerdown", 200, 300, { button: 0, buttons: 1 });
    pointer("pointerleave", 90, 300, { buttons: 1 });
    expect(sent.at(-1)?.type).toBe("down");
    pointer("pointerup", 90, 300, { button: 0, buttons: 0 });
    pointer("pointerleave", 90, 300);
    expect(sent.map(({ type }) => type)).toEqual(["down", "up", "leave"]);
  });

  it("stays a while after a finger lifts", () => {
    pointer("pointerdown", 300, 300, { pointerType: "touch" });
    pointer("pointerup", 300, 300, { pointerType: "touch" });
    pointer("pointerleave", 300, 300, { pointerType: "touch" });
    expect(sent.map(({ type }) => type)).toEqual(["move", "down", "up"]);
  });

  it("is over when the page is taken away", () => {
    pointer("pointermove", 200, 300);
    detach();
    expect(spots()).toEqual([200, "leave"]);
  });
});

describe("the mouse", () => {
  it("lands on the same spot of the page whatever size it is shown at", () => {
    clickAt(100, 100);
    clickAt(500, 300);
    clickAt(900, 500);
    const downs = sent.filter((input) => input.type === "down");
    expect(downs.map(({ x, y }) => [x, y])).toEqual([[0, 0], [800, 400], [1599, 799]]);
  });

  it("ignores the bands around the page", async () => {
    clickAt(500, 60);
    pointer("pointermove", 500, 540);
    wheelAt(500, 60, { deltaY: 40 });
    await settle();
    expect(sent).toEqual([]);
  });

  it("counts quick clicks on one spot and starts over elsewhere", () => {
    clickAt(500, 300);
    clickAt(501, 300);
    clickAt(700, 300);
    const counts = sent.filter((input) => input.type === "down").map(({ clickCount }) => clickCount);
    expect(counts).toEqual([1, 2, 1]);
  });

  it("keeps a drag on the page and lets go of it outside", async () => {
    pointer("pointerdown", 500, 300, { button: 0, buttons: 1 });
    pointer("pointermove", 2000, 300, { buttons: 1 });
    pointer("pointerup", 2000, 300, { button: 0, buttons: 0 });
    await settle();
    expect(sent.map(({ type }) => type)).toEqual(["down", "move", "up"]);
    expect(sent.at(-1)).toMatchObject({ x: 1599, y: 400, buttons: 0 });
  });

  it("lets go of the button when the keyboard moves to another part of the meeting", () => {
    pointer("pointerdown", 500, 300, { button: 0, buttons: 1 });
    keyboard.blur();
    expect(sent.at(-1)).toMatchObject({ type: "up", button: "left" });
  });

  it("sends a burst of moves and scrolls as one of each", async () => {
    for (let step = 0; step < 30; step += 1) pointer("pointermove", 400 + step, 300);
    for (let step = 0; step < 30; step += 1) wheelAt(500, 300, { deltaY: 10 });
    await settle();
    expect(batches).toHaveLength(1);
    expect(sent).toMatchObject([{ type: "move", x: 658 }, { type: "wheel", deltaY: 600 }]);
  });

  it("keeps an enormous scroll inside what the server accepts", async () => {
    wheelAt(500, 300, { deltaY: 900, deltaMode: WheelEvent.DOM_DELTA_LINE });
    await settle();
    expect(sent).toMatchObject([{ type: "wheel", deltaY: 10_000 }]);
  });

  it("leaves pinch zoom to the browser", async () => {
    expect(wheelAt(500, 300, { deltaY: 10 }).defaultPrevented).toBe(true);
    await settle();
    sent = [];
    expect(wheelAt(500, 300, { deltaY: 10, ctrlKey: true }).defaultPrevented).toBe(false);
    await settle();
    expect(sent).toEqual([]);
  });
});

describe("a finger", () => {
  const finger = { pointerType: "touch" };

  it("scrolls when it moves and clicks when it does not", async () => {
    pointer("pointerdown", 500, 300, finger);
    pointer("pointermove", 500, 260, finger);
    pointer("pointermove", 500, 250, finger);
    pointer("pointerup", 500, 250, finger);
    await settle();
    expect(sent).toMatchObject([{ type: "wheel", deltaY: 100 }]);

    sent = [];
    pointer("pointerdown", 500, 300, finger);
    pointer("pointermove", 503, 300, finger);
    pointer("pointerup", 503, 300, finger);
    expect(sent.map(({ type }) => type)).toEqual(["move", "down", "up"]);
    expect(sent[1]).toMatchObject({ x: 800, y: 400 });
  });
});

describe("the keyboard", () => {
  it("types on the page and stays out of the meeting's shortcuts", () => {
    const meeting = vi.fn();
    document.addEventListener("keydown", meeting);
    key("keydown", "m");
    key("keyup", "m");
    document.removeEventListener("keydown", meeting);
    expect(sent).toMatchObject([
      { type: "key", action: "down", key: "m", text: "m" },
      { type: "key", action: "up", key: "m", text: "" },
    ]);
    expect(meeting).not.toHaveBeenCalled();
  });

  it("gives the keys back to the meeting on Escape", () => {
    keyboard.focus();
    key("keydown", "Escape");
    expect(sent.map((input) => input.type === "key" && input.action)).toEqual(["down", "up"]);
    expect(document.activeElement).not.toBe(keyboard);
  });

  it("releases a key that was held while the page lost the keyboard", () => {
    keyboard.focus();
    key("keydown", "ArrowDown");
    keyboard.blur();
    expect(sent.at(-1)).toMatchObject({ type: "key", action: "up", key: "ArrowDown" });
  });

  it("turns this computer's shortcuts into what they mean on the page", async () => {
    key("keydown", "a", { metaKey: true });
    key("keydown", "ArrowLeft", { metaKey: true });
    key("keydown", "ArrowLeft", { altKey: true });
    key("keydown", "[", { metaKey: true });
    key("keydown", "r", { metaKey: true });
    expect(sent[0]).toEqual({ type: "selectAll" });
    expect(sent[1]).toMatchObject({ key: "Home", modifiers: 0 });
    expect(sent[3]).toMatchObject({ key: "ArrowLeft", modifiers: 2 });
    expect(controls).toEqual(["back", "reload"]);

    detach();
    sent = [];
    controls = [];
    attach(false);
    key("keydown", "a", { ctrlKey: true });
    key("keydown", "ArrowRight", { altKey: true });
    expect(sent).toEqual([{ type: "selectAll" }]);
    expect(controls).toEqual(["forward"]);
  });

  it("deletes back to the start of the line with Command and Backspace on a Mac", () => {
    expect(key("keydown", "Backspace", { metaKey: true }).defaultPrevented).toBe(true);
    expect(sent).toMatchObject([
      { action: "down", key: "Backspace", modifiers: 10 },
      { action: "up", key: "Backspace" },
    ]);
  });

  it("leaves the browser its own shortcuts", () => {
    for (const init of [{ metaKey: true }, { metaKey: true, shiftKey: true }]) {
      expect(key("keydown", "t", init).defaultPrevented).toBe(false);
    }
    expect(key("keydown", "Tab", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(sent).toEqual([]);
  });

  it("copies what is selected, and removes it when it was cut", async () => {
    key("keydown", "c", { metaKey: true });
    await settle();
    expect(clipboard).toEqual(["the selection"]);
    expect(sent).toEqual([]);

    key("keydown", "x", { metaKey: true });
    await settle();
    expect(clipboard).toHaveLength(2);
    expect(sent).toEqual([{ type: "cut", text: "the selection" }]);
  });

  it("types what a phone's keyboard writes, including deletions", () => {
    keyboard.value = " hello";
    keyboard.dispatchEvent(new Event("input"));
    keyboard.value = "";
    keyboard.dispatchEvent(new Event("input"));
    expect(sent).toMatchObject([
      { type: "text", text: "hello" },
      { type: "key", action: "down", key: "Backspace" },
      { type: "key", action: "up", key: "Backspace" },
    ]);
  });

  it("waits for a word being composed", () => {
    keyboard.dispatchEvent(new CompositionEvent("compositionstart"));
    keyboard.value = " に";
    keyboard.dispatchEvent(new Event("input"));
    expect(sent).toEqual([]);
    keyboard.value = " 日本";
    keyboard.dispatchEvent(new CompositionEvent("compositionend"));
    expect(sent).toEqual([{ type: "text", text: "日本" }]);
  });

  it("pastes long text in pieces the server accepts", () => {
    const paste = new Event("paste", { cancelable: true });
    Object.assign(paste, { clipboardData: { getData: () => "x".repeat(45_000) } });
    keyboard.dispatchEvent(paste);
    expect(sent.map((input) => input.type === "text" && input.text.length)).toEqual([20_000, 20_000, 5_000]);
  });
});

it("names a site without the parts nobody reads, but shows that it is not secure", () => {
  expect(siteOf("https://www.example.com/a?b")).toBe("example.com");
  expect(siteOf("http://example.com:8080/")).toBe("http://example.com:8080");
});
