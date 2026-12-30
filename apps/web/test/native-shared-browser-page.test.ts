// @vitest-environment happy-dom
import { sharedBrowserInputs, type SharedBrowserInput } from "@conclave/meeting-core/shared-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PainterNews, PainterOrder } from "../src/app/lib/shared-browser/painter-messages";
import type { AppOrder, PageNews } from "../src/native-pages/shared-browser/app-messages";

const PAGE = { width: 1280, height: 960 };
const STAGE = { width: 400, height: 600 };
const FIT = STAGE.width / PAGE.width;
const FIT_TOP = (STAGE.height - PAGE.height * FIT) / 2;
const SLOP = 10;
const SHA = "c".repeat(64);
const CAN_USE: AppOrder = { type: "use", canUse: true, isSharer: false };

type Finger = { id?: number; at?: number };

let told: PageNews[];
let sent: SharedBrowserInput[];
let painter: { orders: PainterOrder[]; say: (news: PainterNews) => void };
let giveFrame: (body: Uint8Array<ArrayBuffer>) => void;
let isTaller: boolean;
let notifyResize: () => void;

const tell = (order: AppOrder) => window.conclaveBrowserOrder?.(order);
const stage = () => document.body.querySelector("div") as HTMLDivElement;
const canvas = () => document.querySelector("canvas") as HTMLCanvasElement;
const ofType = <Type extends SharedBrowserInput["type"]>(type: Type) =>
  sent.filter((input): input is Extract<SharedBrowserInput, { type: Type }> => input.type === type);

const shown = () => {
  const [, left, top, scale] = /translate3d\((.+)px, (.+)px, 0\) scale\((.+)\)/.exec(canvas().style.transform) ?? [];
  return { left: Number(left), top: Number(top), scale: Number(scale) };
};

const pageAt = (x: number, y: number) => {
  const { left, top, scale } = shown();
  return { x: Math.round((x - left) / scale), y: Math.round((y - top) / scale) };
};

const point = (type: string, x: number, y: number, { id = 1, at }: Finger = {}) => {
  const event = new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.defineProperty(event, "timeStamp", { value: at ?? performance.now() });
  stage().dispatchEvent(event);
};

const tap = (x: number, y: number) => {
  point("pointerdown", x, y);
  point("pointerup", x, y);
};

const drag = (from: [number, number], to: [number, number], steps = 10) => {
  point("pointerdown", ...from);
  for (let step = 1; step <= steps; step += 1) {
    vi.advanceTimersByTime(10);
    const part = step / steps;
    point("pointermove", from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part);
  }
};

const total = (axis: "deltaX" | "deltaY") => ofType("wheel").reduce((sum, wheel) => sum + wheel[axis], 0);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  told = [];
  sent = [];
  isTaller = false;
  document.body.innerHTML = "";
  window.history.replaceState(null, "", `?renderer=${SHA}`);
  vi.stubGlobal("PAINTER_SOURCE", "painter");
  vi.stubGlobal(
    "Worker",
    class {
      orders: PainterOrder[] = [];
      onmessage: ((event: { data: PainterNews }) => void) | null = null;
      constructor() {
        painter = { orders: this.orders, say: (news) => this.onmessage?.({ data: news }) };
      }
      postMessage(order: PainterOrder) {
        this.orders.push(order);
      }
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(notify: () => void) {
        notifyResize = notify;
      }
      observe() {
        notifyResize();
      }
    },
  );
  vi.stubGlobal("fetch", (url: URL) => {
    expect(url.pathname).toBe("/frames/next");
    return new Promise<Response>((resolve) => {
      giveFrame = (body) => resolve(new Response(body));
    });
  });
  Object.assign(HTMLCanvasElement.prototype, { transferControlToOffscreen: () => ({}) });
  Object.assign(HTMLElement.prototype, { setPointerCapture: () => undefined });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(STAGE.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => (isTaller ? 800 : STAGE.height));
  vi.stubGlobal("devicePixelRatio", 3);
  window.conclaveBrowserPage = { postMessage: (message) => told.push(JSON.parse(message)) };
  window.conclaveBrowserInput = {
    postMessage: (message) => sent.push(...sharedBrowserInputs.parse(JSON.parse(message))),
  };
  await import("../src/native-pages/shared-browser/page");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const showPage = () => painter.say({ type: "size", ...PAGE });

describe("pictures", () => {
  it("hands each frame to the painter and reports only what the painter drew", async () => {
    expect(told).toEqual([{ type: "ready" }]);
    expect(painter.orders[0]).toMatchObject({ type: "start", rendererSha256: SHA });

    giveFrame(new Uint8Array([0, 0, 1, 2, 9, 8, 7]));
    await vi.waitFor(() => expect(painter.orders).toHaveLength(2));
    const frame = painter.orders[1] as Extract<PainterOrder, { type: "frame" }>;
    expect(frame.id).toBe(258);
    expect([...new Uint8Array(frame.message)]).toEqual([9, 8, 7]);
    expect(told).toHaveLength(1);

    painter.say({ type: "drawn", id: 258, isDrawn: true });
    expect(told.at(-1)).toEqual({ type: "drawn", id: 258, isDrawn: true });
  });

  it("asks again after an empty answer", async () => {
    giveFrame(new Uint8Array());
    await vi.advanceTimersByTimeAsync(300);
    giveFrame(new Uint8Array([0, 0, 0, 5, 1]));
    await vi.waitFor(() => expect(painter.orders.at(-1)).toMatchObject({ type: "frame", id: 5 }));
  });

  it("starts with the page as wide as the stage and says so once", () => {
    showPage();
    showPage();
    expect(shown()).toEqual({ left: 0, top: FIT_TOP, scale: FIT });
    expect(told.filter(({ type }) => type === "shown")).toHaveLength(1);
  });

  it("tells the app when the picture cannot be drawn", () => {
    painter.say({ type: "failed" });
    expect(told.at(-1)).toEqual({ type: "failed" });
  });
});

describe("touch", () => {
  beforeEach(() => {
    showPage();
    tell(CAN_USE);
  });

  it("turns a tap into one click where the finger was", () => {
    const at = pageAt(200, 300);
    tap(200, 300);
    vi.advanceTimersByTime(300);
    expect(sent.map(({ type }) => type)).toEqual(["move", "down", "up"]);
    expect(ofType("down")[0]).toMatchObject({ ...at, button: "left", clickCount: 1 });
  });

  it("zooms to a readable size on a double tap, and back, without clicking", () => {
    const at = pageAt(200, 300);
    tap(200, 300);
    tap(203, 302);
    expect(shown().scale).toBe(0.8);
    expect(pageAt(203, 302).y).toBeCloseTo(pageAt(200, 300).y, -1);
    expect(Math.abs(pageAt(200, 300).x - at.x)).toBeLessThan(8);
    vi.advanceTimersByTime(300);
    tap(100, 300);
    tap(100, 300);
    expect(shown().scale).toBe(FIT);
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([]);
  });

  it("scrolls straight when the finger wanders a little", () => {
    drag([200, 400], [215, 300]);
    vi.advanceTimersByTime(20);
    expect(total("deltaY")).toBeGreaterThan(0);
    expect(total("deltaX")).toBe(0);
  });

  it("scrolls the page by the distance the finger moved and then coasts to a stop", () => {
    drag([200, 400], [200, 290]);
    vi.advanceTimersByTime(20);
    expect(total("deltaY")).toBeCloseTo((110 - SLOP) / FIT, 3);
    point("pointerup", 200, 290);
    vi.advanceTimersByTime(5_000);
    const coasted = total("deltaY");
    expect(coasted).toBeGreaterThan(200 / FIT);
    vi.advanceTimersByTime(5_000);
    expect(total("deltaY")).toBe(coasted);
    expect(ofType("down")).toEqual([]);
  });

  it("stops a coast at the next touch without clicking", () => {
    drag([200, 400], [200, 300]);
    point("pointerup", 200, 300);
    vi.advanceTimersByTime(100);
    tap(200, 300);
    vi.advanceTimersByTime(20);
    const stopped = total("deltaY");
    vi.advanceTimersByTime(2_000);
    expect(total("deltaY")).toBe(stopped);
    expect(ofType("down")).toEqual([]);
  });

  it("moves a zoomed picture first and scrolls the page only past its edge", () => {
    tap(200, 300);
    tap(200, 300);
    const { top } = shown();
    drag([200, 300], [200, 260]);
    vi.advanceTimersByTime(20);
    expect(shown().top).toBeCloseTo(top - 40 + SLOP, 5);
    expect(sent).toEqual([]);
    drag([200, 550], [200, 50]);
    vi.advanceTimersByTime(20);
    expect(shown().top).toBeCloseTo(STAGE.height - PAGE.height * 0.8, 5);
    expect(total("deltaY")).toBeGreaterThan(0);
  });

  it("zooms around two fingers", () => {
    const middle = pageAt(200, 300);
    point("pointerdown", 180, 300);
    point("pointerdown", 220, 300, { id: 2 });
    point("pointermove", 140, 300);
    point("pointermove", 260, 300, { id: 2 });
    expect(shown().scale).toBeCloseTo(FIT * 3, 5);
    expect(pageAt(200, 300)).toEqual(middle);
    point("pointerup", 140, 300);
    point("pointerup", 260, 300, { id: 2 });
    vi.advanceTimersByTime(1_000);
    expect(sent).toEqual([]);
  });

  it("selects text when a held finger moves, then asks for the menu", () => {
    const from = pageAt(100, 300);
    const to = pageAt(200, 300);
    point("pointerdown", 100, 300);
    vi.advanceTimersByTime(600);
    expect(told.at(-1)).toEqual({ type: "held" });
    point("pointermove", 200, 300);
    point("pointerup", 200, 300);
    expect(sent.map(({ type }) => type)).toEqual(["move", "down", "move", "up"]);
    expect(ofType("down")[0]).toMatchObject(from);
    expect(ofType("up")[0]).toMatchObject(to);
    expect(told.at(-1)).toEqual({ type: "menu", x: 200, y: 300 });
  });

  it("lets a watcher zoom but sends nothing", () => {
    tell({ type: "use", canUse: false, isSharer: false });
    tap(200, 300);
    vi.advanceTimersByTime(300);
    drag([200, 400], [200, 300]);
    point("pointerup", 200, 300);
    vi.advanceTimersByTime(1_000);
    point("pointerdown", 200, 300);
    vi.advanceTimersByTime(600);
    point("pointerup", 200, 300);
    tell({ type: "text", text: "no" });
    tell({ type: "key", key: "Enter" });
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([]);
    expect(told.some(({ type }) => type === "menu")).toBe(false);
    tap(200, 300);
    tap(200, 300);
    expect(shown().scale).toBe(0.8);
  });

  it("lets go of a selection when the right to use the page ends", () => {
    point("pointerdown", 100, 300);
    vi.advanceTimersByTime(600);
    point("pointermove", 200, 300);
    tell({ type: "use", canUse: false, isSharer: false });
    expect(sent.at(-1)?.type).toBe("up");
  });
});

describe("typing", () => {
  beforeEach(() => {
    showPage();
    tell(CAN_USE);
  });

  it("sends text whole and keys as a press and a release", () => {
    tell({ type: "text", text: "héllo 👋" });
    tell({ type: "key", key: "Backspace" });
    tell({ type: "selectAll" });
    expect(sent).toEqual([
      { type: "text", text: "héllo 👋" },
      { type: "key", action: "down", key: "Backspace", code: "Backspace", keyCode: 8, text: "", modifiers: 0 },
      { type: "key", action: "up", key: "Backspace", code: "Backspace", keyCode: 8, text: "", modifiers: 0 },
      { type: "selectAll" },
    ]);
  });

  it("brings the tapped place into reading size while typing and puts the page back after", () => {
    const at = pageAt(300, 400);
    tap(300, 400);
    vi.advanceTimersByTime(300);
    tell({ type: "typing", isTyping: true });
    const { left, top, scale } = shown();
    expect(scale).toBe(0.8);
    expect(left + at.x * scale).toBeGreaterThan(0);
    expect(left + at.x * scale).toBeLessThan(STAGE.width);
    expect(top + at.y * scale).toBeLessThan(STAGE.height);
    tell({ type: "typing", isTyping: false });
    expect(shown().scale).toBe(FIT);
  });
});

describe("the page's size", () => {
  const sizes = () => told.filter(({ type }) => type === "resize");

  it("is set by the person sharing, once per change", () => {
    tell({ type: "use", canUse: true, isSharer: true });
    tell({ type: "stage", ...STAGE });
    vi.advanceTimersByTime(0);
    expect(sizes()).toEqual([{ type: "resize", width: 1280, height: 1440 }]);
    tell({ type: "stage", ...STAGE });
    vi.advanceTimersByTime(300);
    expect(sizes()).toHaveLength(1);
    tell({ type: "stage", width: 800, height: 360 });
    vi.advanceTimersByTime(300);
    expect(sizes().at(-1)).toEqual({ type: "resize", width: 1280, height: 576 });
  });

  it("is left alone by everyone else", () => {
    tell(CAN_USE);
    tell({ type: "stage", ...STAGE });
    vi.advanceTimersByTime(1_000);
    expect(sizes()).toEqual([]);
  });

  it("stays centred when the stage grows", () => {
    showPage();
    isTaller = true;
    notifyResize();
    expect(shown().top).toBeCloseTo((800 - PAGE.height * FIT) / 2, 5);
  });
});
