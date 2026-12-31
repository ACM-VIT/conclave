// @vitest-environment happy-dom
import { sharedBrowserInputs, type SharedBrowserInput } from "@conclave/meeting-core/shared-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTROL, SHIFT } from "../src/app/lib/shared-browser/page-keys";
import type { PainterNews, PainterOrder } from "../src/app/lib/shared-browser/painter-messages";
import type { AppOrder, PageNews } from "../src/native-pages/shared-browser/app-messages";

const PAGE = { width: 1280, height: 960 };
const STAGE = { width: 400, height: 600 };
const FIT = STAGE.width / PAGE.width;
const FIT_TOP = (STAGE.height - PAGE.height * FIT) / 2;
const SLOP = 10;
const TAG = { width: 60, height: 20 };
const SHA = "c".repeat(64);
const CAN_USE: AppOrder = { type: "use", canUse: true, isSharer: false };

type Finger = { id?: number; at?: number } & PointerEventInit;

let told: PageNews[];
let sent: SharedBrowserInput[];
let painter: { orders: PainterOrder[]; say: (news: PainterNews) => void };
let giveFrame: (body: Uint8Array<ArrayBuffer>) => void;
let isTaller: boolean;
let drawnPictures: ImageBitmap[];
let notifyResize: () => void;

const tell = (order: AppOrder) => window.conclaveBrowserOrder?.(order);
const stage = () => document.body.querySelector("div") as HTMLDivElement;
const paper = () => document.querySelector(".paper") as HTMLDivElement;
const closeUp = () => document.querySelectorAll("canvas")[1] as HTMLCanvasElement;
const lastLook = () =>
  painter.orders.findLast((order): order is Extract<PainterOrder, { type: "look" }> => order.type === "look");
const ofType = <Type extends SharedBrowserInput["type"]>(type: Type) =>
  sent.filter((input): input is Extract<SharedBrowserInput, { type: Type }> => input.type === type);

const shown = () => {
  const [, left, top, scale] = /translate3d\((.+)px, (.+)px, 0\) scale\((.+)\)/.exec(paper().style.transform) ?? [];
  return { left: Number(left), top: Number(top), scale: Number(scale) };
};

const pageAt = (x: number, y: number) => {
  const { left, top, scale } = shown();
  return { x: Math.round((x - left) / scale), y: Math.round((y - top) / scale) };
};

const point = (type: string, x: number, y: number, { id = 1, at, pointerType = "touch", ...held }: Finger = {}) => {
  const where = { pointerId: id, pointerType, clientX: x, clientY: y };
  const event = new PointerEvent(type, { ...held, ...where, bubbles: true, cancelable: true });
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
  drawnPictures = [];
  Object.assign(HTMLCanvasElement.prototype, {
    transferControlToOffscreen: () => ({}),
    getContext: () => ({ transferFromImageBitmap: (picture: ImageBitmap) => drawnPictures.push(picture) }),
  });
  Object.assign(HTMLElement.prototype, { setPointerCapture: () => undefined });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(STAGE.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => (isTaller ? 800 : STAGE.height));
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(TAG.width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(TAG.height);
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

const showPage = (size = PAGE) => painter.say({ type: "size", ...size });

describe("pictures", () => {
  it("hands each frame to the painter and reports only what the painter drew", async () => {
    expect(told).toEqual([{ type: "ready" }]);
    expect(painter.orders[0]).toMatchObject({ type: "start", rendererSha256: SHA });

    giveFrame(new Uint8Array([0, 0, 1, 2, 9, 8, 7]));
    await vi.waitFor(() => expect(painter.orders.at(-1)?.type).toBe("frame"));
    const frame = painter.orders.at(-1) as Extract<PainterOrder, { type: "frame" }>;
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

  it("tells the app the new size of the page when it changes", () => {
    showPage();
    showPage({ width: 390, height: 700 });
    expect(told.filter(({ type }) => type === "shown")).toEqual([
      { type: "shown", ...PAGE },
      { type: "shown", width: 390, height: 700 },
    ]);
  });

  it("asks for a page as sharp as the screen before the first picture", () => {
    expect(painter.orders[1]).toEqual({
      type: "look",
      room: { width: STAGE.width * 3, height: Number.POSITIVE_INFINITY },
      closeUp: null,
    });
  });

  it("asks for a sharp close-up of what is visible once a zoom has settled", () => {
    showPage();
    tap(200, 300);
    tap(200, 300);
    expect(lastLook()).toMatchObject({ closeUp: null });
    vi.advanceTimersByTime(200);
    const { left, top, scale } = shown();
    const area = { left: -left / scale, top: -top / scale, width: STAGE.width / scale, height: STAGE.height / scale, scale: scale * 3 };
    const asked = lastLook()?.closeUp;
    for (const side of ["left", "top", "width", "height", "scale"] as const) expect(asked?.[side]).toBeCloseTo(area[side]);

    const picture = { width: 1200, height: 1800 } as ImageBitmap;
    painter.say({ type: "closeUp", closeUp: { area, picture } });
    expect(drawnPictures).toEqual([picture]);
    expect(closeUp().hidden).toBe(false);
    expect(closeUp().style.left).toBe(`${area.left}px`);
    expect(closeUp().style.width).toBe("500px");

    painter.say({ type: "closeUp", closeUp: null });
    expect(closeUp().hidden).toBe(true);
    tap(200, 300);
    tap(200, 300);
    vi.advanceTimersByTime(200);
    expect(lastLook()).toMatchObject({ closeUp: null });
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

  it("zooms in and out of the fitted size when the fingers move a little at a time", () => {
    point("pointerdown", 180, 300);
    point("pointerdown", 220, 300, { id: 2 });
    for (let step = 1; step <= 160; step += 1) {
      point("pointermove", 180 - step / 4, 300);
      point("pointermove", 220 + step / 4, 300, { id: 2 });
    }
    expect(shown().scale).toBeCloseTo(FIT * 3, 5);
    for (let step = 159; step >= 0; step -= 1) {
      point("pointermove", 180 - step / 4, 300);
      point("pointermove", 220 + step / 4, 300, { id: 2 });
    }
    expect(shown().scale).toBeCloseTo(FIT, 5);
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

  it("gives the app a tap that is not for the page", () => {
    const taps = () => told.filter(({ type }) => type === "tapped").length;
    tap(200, 300);
    vi.advanceTimersByTime(300);
    expect(taps()).toBe(0);
    tap(200, 5);
    vi.advanceTimersByTime(300);
    expect(taps()).toBe(1);
    tell({ type: "use", canUse: false, isSharer: false });
    tap(200, 300);
    vi.advanceTimersByTime(300);
    expect(taps()).toBe(2);
    tap(200, 300);
    tap(200, 300);
    vi.advanceTimersByTime(300);
    expect(taps()).toBe(2);
  });

  it("lets go of a selection when the right to use the page ends", () => {
    point("pointerdown", 100, 300);
    vi.advanceTimersByTime(600);
    point("pointermove", 200, 300);
    tell({ type: "use", canUse: false, isSharer: false });
    expect(sent.at(-1)?.type).toBe("up");
  });
});

describe("a mouse or trackpad", () => {
  const MOUSE = { pointerType: "mouse" };

  beforeEach(() => {
    showPage();
    tell(CAN_USE);
  });

  it("points at the page 20 times a second and says when it leaves", () => {
    for (let step = 0; step < 100; step += 1) {
      point("pointermove", 100 + step, 300, MOUSE);
      vi.advanceTimersByTime(10);
    }
    expect(ofType("move").length).toBeGreaterThan(15);
    expect(ofType("move").length).toBeLessThanOrEqual(21);
    expect(ofType("move").every(({ buttons }) => buttons === 0)).toBe(true);
    point("pointermove", 100, FIT_TOP - 20, MOUSE);
    expect(sent.at(-1)).toEqual({ type: "leave" });
    point("pointerleave", 100, 0, MOUSE);
    expect(ofType("leave")).toHaveLength(1);
  });

  const MOUSE_DOWN = { ...MOUSE, button: 0, buttons: 1 };
  const kinds = () => sent.map(({ type }) => type);

  const click = (x: number, y: number, held: PointerEventInit = {}) => {
    point("pointerdown", x, y, { ...MOUSE_DOWN, ...held });
    point("pointerup", x, y, { ...MOUSE, ...held, buttons: 0 });
  };

  it("drags on the page and does not scroll or move the picture", () => {
    const before = shown();
    point("pointerdown", 100, 300, MOUSE_DOWN);
    expect(sent).toEqual([
      { type: "down", ...pageAt(100, 300), button: "left", buttons: 1, clickCount: 1, modifiers: 0 },
    ]);
    for (let step = 1; step <= 10; step += 1) {
      point("pointermove", 100 + step * 10, 300, { ...MOUSE, buttons: 1 });
      vi.advanceTimersByTime(20);
    }
    point("pointerup", 200, 300, MOUSE);
    expect(ofType("move").every(({ buttons }) => buttons === 1)).toBe(true);
    expect(ofType("move").at(-1)).toMatchObject(pageAt(200, 300));
    expect(sent.at(-1)).toMatchObject({ type: "up", ...pageAt(200, 300), button: "left", buttons: 0 });
    vi.advanceTimersByTime(1_000);
    expect(kinds().filter((kind) => kind !== "move")).toEqual(["down", "up"]);
    expect(shown()).toEqual(before);
    expect(told.some(({ type }) => type === "held" || type === "menu")).toBe(false);
  });

  it("keeps a drag that goes off the page until the button is up", () => {
    point("pointerdown", 100, 300, MOUSE_DOWN);
    point("pointermove", 100, FIT_TOP - 40, { ...MOUSE, buttons: 1 });
    point("pointerleave", 100, 0, { ...MOUSE, buttons: 1 });
    vi.advanceTimersByTime(50);
    expect(kinds()).toEqual(["down", "move"]);
    point("pointerup", 100, 0, MOUSE);
    expect(sent.at(-1)).toMatchObject({ type: "up", y: 0 });
    point("pointermove", 100, 0, MOUSE);
    expect(sent.at(-1)).toEqual({ type: "leave" });
  });

  it("clicks at once, counts a double click, and passes the right button and held keys on", () => {
    click(200, 300);
    expect(kinds()).toEqual(["down", "up"]);
    click(201, 300);
    click(300, 300, { button: 2, buttons: 2, shiftKey: true });
    click(320, 320, { metaKey: true });
    expect(ofType("down").map(({ button, clickCount, modifiers }) => [button, clickCount, modifiers])).toEqual([
      ["left", 1, 0],
      ["left", 2, 0],
      ["right", 1, SHIFT],
      ["left", 1, CONTROL],
    ]);
    vi.advanceTimersByTime(300);
    expect(shown().scale).toBe(FIT);
  });

  it("is where the keyboard zooms to after a click, but not after a drag", () => {
    point("pointerdown", 100, 300, MOUSE_DOWN);
    point("pointermove", 200, 300, { ...MOUSE, buttons: 1 });
    point("pointermove", 101, 300, { ...MOUSE, buttons: 1 });
    point("pointerup", 101, 300, MOUSE);
    tell({ type: "typing", isTyping: true });
    expect(shown().scale).toBe(FIT);
    tell({ type: "typing", isTyping: false });
    click(300, 400);
    tell({ type: "typing", isTyping: true });
    expect(shown().scale).toBe(0.8);
  });

  it("moves only the picture of someone who can only watch, and still shows the call controls", () => {
    tell({ type: "use", canUse: false, isSharer: false });
    point("pointerdown", 200, 300, MOUSE_DOWN);
    point("pointermove", 200, 200, { ...MOUSE, buttons: 1 });
    point("pointerup", 200, 200, MOUSE);
    vi.advanceTimersByTime(1_000);
    click(200, 300);
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([]);
    expect(told.at(-1)).toEqual({ type: "tapped" });
  });

  it("lets go of the button when the right to use the page ends", () => {
    point("pointerdown", 100, 300, MOUSE_DOWN);
    tell({ type: "use", canUse: false, isSharer: false });
    expect(sent.at(-1)).toMatchObject({ type: "up", button: "left" });
    point("pointerup", 100, 300, MOUSE);
    expect(ofType("up")).toHaveLength(1);
  });

  it("and a finger do not press at the same time", () => {
    point("pointerdown", 100, 300, MOUSE_DOWN);
    point("pointerdown", 200, 300, { id: 2 });
    point("pointermove", 200, 200, { id: 2 });
    point("pointerup", 200, 200, { id: 2 });
    point("pointerup", 100, 300, MOUSE);
    point("pointerdown", 200, 300, { id: 2 });
    point("pointerdown", 100, 300, MOUSE_DOWN);
    point("pointerup", 100, 300, MOUSE);
    point("pointercancel", 200, 300, { id: 2 });
    vi.advanceTimersByTime(300);
    expect(kinds()).toEqual(["down", "up"]);
    expect(shown().scale).toBe(FIT);
  });

  it("does not take a finger that lifts for a pointer that left", () => {
    tap(200, 300);
    point("pointerleave", 200, 300);
    vi.advanceTimersByTime(300);
    expect(ofType("up")).toHaveLength(1);
    expect(ofType("leave")).toHaveLength(0);
  });
});

describe("other people's cursors", () => {
  const MAYA = { key: 1, name: "Maya", color: "#ff5eae" };
  const SAM = { key: 2, name: "Sam Rivera", color: "#6366f1" };
  const layer = () => document.querySelector<HTMLElement>(".cursors")!;
  const cursor = (name: string) =>
    [...layer().children].find(({ textContent }) => textContent === name) as HTMLElement;
  const offset = (element: Element) =>
    ((element as HTMLElement).style.transform.match(/-?[\d.]+(?=px)/g) ?? []).map(Number);
  const tip = (name: string) => {
    const [left, top] = offset(layer());
    const [x, y] = offset(cursor(name));
    return { x: left + x, y: top + y };
  };
  const tag = (name: string) => {
    const [x, y] = offset(cursor(name).querySelector(".tag")!);
    return { x: tip(name).x + x, y: tip(name).y + y };
  };
  const expectOnScreen = (name: string) => {
    const { x, y } = tag(name);
    expect(x).toBeGreaterThanOrEqual(-1);
    expect(y).toBeGreaterThanOrEqual(-1);
    expect(x + TAG.width).toBeLessThanOrEqual(STAGE.width + 1);
    expect(y + TAG.height).toBeLessThanOrEqual(STAGE.height + 1);
  };

  beforeEach(() => {
    showPage();
    tell({ type: "cursorOwners", owners: [MAYA, SAM] });
  });

  it("stand where they point, in their owner's colour and out of a screen reader's way", () => {
    tell({ type: "cursors", cursors: [[1, 640, 480, 0, 0]] });
    expect(tip("Maya").x).toBeCloseTo(200, 0);
    expect(tip("Maya").y).toBeCloseTo(300, 0);
    expect(cursor("Maya").style.getPropertyValue("--color")).toBe(MAYA.color);
    expect(cursor("Maya").hasAttribute("data-shown")).toBe(true);
    expect(cursor("Sam Rivera").hasAttribute("data-shown")).toBe(false);
    expect(layer().getAttribute("aria-hidden")).toBe("true");
  });

  it("move with the picture and keep their size when it is zoomed", () => {
    tell({ type: "cursors", cursors: [[1, 640, 480, 0, 0]] });
    tap(200, 300);
    vi.advanceTimersByTime(100);
    tap(200, 300);
    expect(shown().scale).toBeGreaterThan(FIT * 1.9);
    const { left, top, scale } = shown();
    expect(tip("Maya").x).toBeCloseTo(left + 640 * scale, -0.5);
    expect(tip("Maya").y).toBeCloseTo(top + 480 * scale, -0.5);
    expect(`${layer().style.transform}${cursor("Maya").style.transform}`).not.toContain("scale");

    const before = tip("Maya");
    drag([200, 300], [140, 300]);
    expect(tip("Maya").x).toBeCloseTo(before.x - (60 - SLOP), -0.5);
  });

  it("keep their name on the screen when they point past its edge", () => {
    tell({ type: "zoom", isIn: true });
    tell({ type: "zoom", isIn: true });
    tell({ type: "zoom", isIn: true });
    tell({ type: "cursors", cursors: [[1, 0, 0, 0, 0], [2, 1_279, 959, 0, 0]] });
    expect(tip("Maya").x).toBeLessThan(0);
    expect(tip("Sam Rivera").x).toBeGreaterThan(STAGE.width);
    expectOnScreen("Maya");
    expectOnScreen("Sam Rivera");
  });

  it("take a new name in place and go with their owner", () => {
    tell({ type: "cursors", cursors: [[1, 640, 480, 0, 1], [2, 10, 10, 0, 0]] });
    const maya = cursor("Maya");
    tell({ type: "cursorOwners", owners: [{ ...MAYA, name: "Maya Lopez" }] });
    expect(cursor("Maya Lopez")).toBe(maya);
    expect(maya.hasAttribute("data-shown") && maya.hasAttribute("data-typing")).toBe(true);
    expect(layer().children).toHaveLength(1);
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

  it.each([
    ["by letter while selecting", { isExtending: true }, "ArrowLeft", 37, SHIFT],
    ["by word", { reach: "word" }, "ArrowLeft", 37, CONTROL],
    ["by word while selecting", { reach: "word", isExtending: true }, "ArrowLeft", 37, CONTROL | SHIFT],
    ["to the edge of the line", { reach: "line" }, "Home", 36, 0],
    ["to the edge of the line while selecting", { reach: "line", isExtending: true }, "Home", 36, SHIFT],
  ] as const)("moves the text cursor %s", (_name, held, key, keyCode, modifiers) => {
    tell({ type: "key", key: "ArrowLeft", ...held });
    const press = { type: "key", key, code: key, keyCode, text: "", modifiers };
    expect(sent).toEqual([
      { ...press, action: "down" },
      { ...press, action: "up" },
    ]);
  });

  it("cuts only what was copied", () => {
    tell({ type: "cut", text: "a word" });
    expect(sent).toEqual([{ type: "cut", text: "a word" }]);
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
