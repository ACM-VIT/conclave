// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSharedBrowserLink, type FrameListener, type SharedBrowserLink } from "../src/app/lib/shared-browser/page-link";
import { showPagePicture } from "../src/app/lib/shared-browser/page-picture";
import type { PainterNews, PainterOrder } from "../src/app/lib/shared-browser/painter-messages";
import type { Socket } from "socket.io-client";

class FakeWorker {
  static last: FakeWorker;
  orders: PainterOrder[] = [];
  isRunning = true;
  onmessage: ((event: { data: PainterNews }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(order: PainterOrder) {
    this.orders.push(order);
  }
  terminate() {
    this.isRunning = false;
  }
  say(news: PainterNews) {
    this.onmessage?.({ data: news });
  }
}

let frame: HTMLDivElement;
let listener: FrameListener | null;
let isHidden: boolean;
let onFailed: ReturnType<typeof vi.fn<() => void>>;
let stop: () => void;
let stage: { width: number; height: number };
let screens: EventTarget[];
let asked: string[];

const link = {
  watch: (onFrame: FrameListener) => {
    listener = onFrame;
    return () => {
      listener = null;
    };
  },
} as SharedBrowserLink;

const setHidden = (value: boolean) => {
  isHidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
  Object.assign(HTMLCanvasElement.prototype, { transferControlToOffscreen: () => ({}) });
  isHidden = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (isHidden ? "hidden" : "visible"));
  listener = null;
  onFailed = vi.fn();
  stage = { width: 700, height: 400 };
  vi.stubGlobal("devicePixelRatio", 2);
  screens = [];
  asked = [];
  vi.stubGlobal("matchMedia", (query: string) => {
    asked.push(query);
    screens.push(new EventTarget());
    return screens.at(-1);
  });
  frame = document.createElement("div");
  vi.spyOn(frame, "getBoundingClientRect").mockImplementation(() => stage as DOMRect);
  stop = showPagePicture({
    frame,
    link,
    assetsUrl: "http://sfu.example",
    rendererSha256: "c".repeat(64),
    onSize: () => undefined,
    onFailed,
  });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("tells the server what became of each frame", () => {
  const answers: [string, boolean][] = [];
  listener?.(new ArrayBuffer(1), (isDrawn) => answers.push(["first", isDrawn]));
  listener?.(new ArrayBuffer(1), (isDrawn) => answers.push(["second", isDrawn]));
  const ids = FakeWorker.last.orders.flatMap((order) => (order.type === "frame" ? [order.id] : []));
  FakeWorker.last.say({ type: "drawn", id: ids[0], isDrawn: true });
  FakeWorker.last.say({ type: "drawn", id: ids[1], isDrawn: false });
  expect(answers).toEqual([["first", true], ["second", false]]);
});

it("asks for as many pixels as the screen has, before the first frame and after a resize", () => {
  const looks = () => FakeWorker.last.orders.filter((order) => order.type === "look");
  expect(FakeWorker.last.orders[1]).toEqual({ type: "look", room: { width: 1400, height: 800 }, closeUp: null });
  stage = { width: 900, height: 500 };
  window.dispatchEvent(new Event("resize"));
  window.dispatchEvent(new Event("resize"));
  vi.advanceTimersByTime(1_000);
  expect(looks()).toHaveLength(2);
  expect(looks()[1]).toMatchObject({ room: { width: 1800, height: 1000 } });
});

it("asks for more pixels on a screen that has more of them", () => {
  vi.stubGlobal("devicePixelRatio", 3);
  screens.at(-1)?.dispatchEvent(new Event("change"));
  vi.advanceTimersByTime(1_000);
  expect(FakeWorker.last.orders.at(-1)).toMatchObject({ type: "look", room: { width: 2100, height: 1200 } });
  expect(asked).toEqual(["(resolution: 2dppx)", "(resolution: 3dppx)"]);
});

it("watches again from the start when the painter lost the page, but not for a tab nobody looks at", () => {
  const first = listener;
  FakeWorker.last.say({ type: "lost" });
  expect(listener).not.toBeNull();
  expect(listener).not.toBe(first);
  setHidden(true);
  vi.advanceTimersByTime(15_000);
  FakeWorker.last.say({ type: "lost" });
  expect(listener).toBeNull();
});

it("stops the frames of a tab nobody has looked at for a while and starts them again", () => {
  setHidden(true);
  vi.advanceTimersByTime(10_000);
  expect(listener).not.toBeNull();
  setHidden(false);
  setHidden(true);
  vi.advanceTimersByTime(14_000);
  expect(listener).not.toBeNull();
  vi.advanceTimersByTime(1_000);
  expect(listener).toBeNull();
  setHidden(false);
  expect(listener).not.toBeNull();
});

it("stops everything when the page cannot be drawn", () => {
  FakeWorker.last.say({ type: "failed" });
  expect(onFailed).toHaveBeenCalledOnce();
  expect(listener).toBeNull();
  expect(FakeWorker.last.isRunning).toBe(false);
});

it("asks to watch until the server agrees, and says when it stops", async () => {
  const sent: string[] = [];
  let answers: unknown[] = [{ error: "Not in a room" }, { success: true }];
  const line = {
    connected: true,
    on: vi.fn(),
    off: vi.fn(),
    emit: (event: string) => void sent.push(event),
    timeout: () => ({
      emitWithAck: async (event: string) => {
        sent.push(event);
        return answers.shift();
      },
    }),
  };
  const unwatch = createSharedBrowserLink(() => line as unknown as Socket, () => null).watch(() => undefined);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).toEqual(["browser:watch", "browser:watch"]);
  unwatch();
  expect(sent.at(-1)).toBe("browser:unwatch");
  expect(line.off).toHaveBeenCalledWith("browser:frame", expect.any(Function));

  sent.length = 0;
  answers = [{ error: "Not in a room" }];
  createSharedBrowserLink(() => line as unknown as Socket, () => null).watch(() => undefined)();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).toEqual(["browser:watch", "browser:unwatch"]);
});

it("answers with an error when the meeting server says nothing", async () => {
  const silent = { connected: true, timeout: () => ({ emitWithAck: () => Promise.reject(new Error("timeout")) }) };
  for (const line of [null, silent as unknown as Socket]) {
    const offline = createSharedBrowserLink(() => line, () => null);
    await expect(offline.control("reload")).resolves.toHaveProperty("error");
    await expect(offline.copy()).rejects.toThrow();
  }
});
