import { afterEach, describe, expect, it, vi } from "vitest";
import { SceneRelay, type SceneRelayOptions } from "../server/sharedBrowser/sceneRelay.js";
import { BrowserViewer, image, namedFont, resourceBatch, resourceEntry } from "./support/browserViewer.js";

afterEach(() => {
  vi.useRealTimers();
});

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
};

const start = (options: Partial<SceneRelayOptions> = {}) => {
  const viewers = new Map<string, BrowserViewer>();
  const holding = new Map<string, boolean[]>();
  const restartStream = vi.fn();
  const fonts: string[] = [];
  const posts: string[][] = [];
  const relay = new SceneRelay({
    send: (ids, message) => {
      posts.push(ids);
      for (const id of ids) {
        const isDrawn = viewers.get(id)!.receive(message);
        const held = holding.get(id);
        if (held) held.push(isDrawn);
        else relay.acknowledge(id, isDrawn);
      }
    },
    restartStream,
    onFont: (name) => fonts.push(name),
    ...options,
  });
  const join = (id: string, { isSlow = false } = {}): BrowserViewer => {
    const viewer = new BrowserViewer();
    viewers.set(id, viewer);
    if (isSlow) holding.set(id, []);
    relay.join(id);
    return viewer;
  };
  const release = (id: string): void => {
    for (const isDrawn of holding.get(id)!.splice(0)) relay.acknowledge(id, isDrawn);
  };
  const draw = (text: string) => relay.addScene({ width: 1280, height: 720, bytes: Buffer.from(text) });
  return { relay, join, release, draw, restartStream, fonts, posts };
};

describe("the picture everyone sees", () => {
  it("reaches a late joiner whole, with everything the page has used", async () => {
    const { relay, join, draw } = start();
    relay.addResources(resourceBatch(image("logo")));
    draw("page one");
    relay.addResources(resourceBatch(image("photo")));
    draw("page two");
    const late = join("late");
    await settle();
    expect(late.headers).toHaveLength(1);
    expect(late.headers[0]).toMatchObject({ isReset: true, isChange: false, width: 1280, height: 720 });
    expect(late.resources).toEqual(["logo", "photo"]);
    expect(late.picture).toBe("page two");
  });

  it("changes with small messages once the first picture is there", async () => {
    const { join, draw } = start();
    const page = Array.from({ length: 4_000 }, (_, index) => String.fromCharCode(33 + ((index * 7_919) % 90))).join("");
    draw(page);
    const viewer = join("viewer");
    await settle();
    const next = `${page.slice(0, 2_000)}!${page.slice(2_001)}`;
    draw(next);
    await settle();
    expect(viewer.picture).toBe(next);
    expect(viewer.headers[1]).toMatchObject({ isReset: false, isChange: true });
    expect(viewer.sizes[1]).toBeLessThan(80);
  });

  it("skips ahead for a slow viewer and never holds up the others", async () => {
    const { join, release, draw } = start();
    const fast = join("fast");
    const slow = join("slow", { isSlow: true });
    for (let step = 1; step <= 12; step += 1) {
      draw(`step ${String(step).padStart(2, "0")}`);
      await settle();
    }
    expect(fast.headers).toHaveLength(12);
    expect(slow.headers).toHaveLength(2);
    release("slow");
    await settle();
    expect(slow.headers).toHaveLength(3);
    expect(slow.picture).toBe("step 12");
    expect(slow.headers[2].isChange).toBe(false);
  });

  it("starts clean after a navigation", async () => {
    const { relay, join, draw } = start();
    const viewer = join("viewer");
    relay.addResources(resourceBatch(image("old logo")));
    draw("old page");
    await settle();
    relay.reset();
    relay.addResources(resourceBatch(image("new logo")));
    draw("new page");
    await settle();
    expect(viewer.headers.at(-1)).toMatchObject({ isReset: true, isChange: false });
    expect(viewer.resources).toEqual(["new logo"]);
    expect(viewer.picture).toBe("new page");
  });

  it("sends everything again to a viewer that could not draw", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    const { relay, join, draw } = start();
    const settled = () => vi.waitFor(() => new Promise((resolve) => setImmediate(resolve)));
    relay.addResources(resourceBatch(image("logo")));
    draw("page");
    const viewer = join("viewer", { isSlow: true });
    await vi.waitFor(() => expect(viewer.headers).toHaveLength(1));
    relay.acknowledge("viewer", false);
    await settled();
    expect(viewer.headers).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    await vi.waitFor(() => expect(viewer.headers).toHaveLength(2));
    expect(viewer.headers[1].isReset).toBe(true);
    expect(viewer.resources).toEqual(["logo"]);
  });

  it("starts over for a viewer whose draw failed while the next picture was being packed", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    const { relay, join, draw } = start();
    const settled = () => vi.waitFor(() => new Promise((resolve) => setImmediate(resolve)));
    draw("page one");
    const viewer = join("viewer", { isSlow: true });
    await vi.waitFor(() => expect(viewer.headers).toHaveLength(1));
    draw("page two");
    relay.acknowledge("viewer", false);
    await settled();
    await settled();
    expect(viewer.headers).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    await vi.waitFor(() => expect(viewer.headers).toHaveLength(2));
    expect(viewer.headers[1].isReset).toBe(true);
    expect(viewer.picture).toBe("page two");
  });

  it("splits large resources so the meeting's own messages fit between them", async () => {
    const { relay, join, draw } = start();
    const noise = () => resourceEntry(2, Buffer.from(crypto.getRandomValues(new Uint8Array(50_000))));
    relay.addResources(resourceBatch(...Array.from({ length: 40 }, noise)));
    draw("page");
    const viewer = join("viewer");
    await vi.waitFor(() => expect(viewer.picture).toBe("page"));
    expect(viewer.resources).toHaveLength(40);
    expect(Math.max(...viewer.sizes)).toBeLessThan(260_000);
    expect(viewer.headers.filter(({ isReset }) => isReset)).toHaveLength(1);
  });

  it("keeps a bounded amount and asks the page to start over when it had to forget", async () => {
    const { relay, join, draw, restartStream } = start();
    const large = Buffer.alloc(9 * 1024 * 1024);
    relay.addResources(resourceBatch(resourceEntry(2, large), resourceEntry(2, large)));
    expect(restartStream).not.toHaveBeenCalled();
    relay.addResources(resourceBatch(resourceEntry(2, large)));
    relay.addResources(resourceBatch(resourceEntry(2, large)));
    expect(restartStream).not.toHaveBeenCalled();
    draw("page");
    const viewer = join("viewer");
    expect(restartStream).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(viewer.picture).toBe("page"));
    expect(viewer.resources).toHaveLength(2);
  });

  it("starts over again later, less and less often, while someone still misses a part", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const { relay, join, draw, restartStream } = start();
      const large = Buffer.alloc(13 * 1024 * 1024);
      const streamTooMuch = (page: string) => {
        relay.reset();
        relay.addResources(resourceBatch(resourceEntry(2, large), resourceEntry(2, large)));
        draw(page);
      };
      const shows = async (page: string) => {
        while (viewer.picture !== page) await new Promise((resolve) => setImmediate(resolve));
      };
      streamTooMuch("first");
      const viewer = join("viewer");
      await shows("first");
      expect(restartStream).toHaveBeenCalledTimes(1);

      streamTooMuch("second");
      await shows("second");
      vi.advanceTimersByTime(29_000);
      expect(restartStream).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1_000);
      expect(restartStream).toHaveBeenCalledTimes(2);

      streamTooMuch("third");
      await shows("third");
      vi.advanceTimersByTime(59_000);
      expect(restartStream).toHaveBeenCalledTimes(2);
      relay.leave("viewer");
      vi.advanceTimersByTime(600_000);
      expect(restartStream).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not restart a healthy page for a part the last page was missing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { relay, join, draw, restartStream } = start();
    const large = Buffer.alloc(13 * 1024 * 1024);
    const tooMuch = () => relay.addResources(resourceBatch(resourceEntry(2, large), resourceEntry(2, large)));
    const shows = async (page: string) => {
      while (viewer.picture !== page) await new Promise((resolve) => setImmediate(resolve));
    };
    tooMuch();
    draw("first");
    const viewer = join("viewer", { isSlow: true });
    await shows("first");
    tooMuch();
    draw("second");
    await shows("second");
    expect(restartStream).toHaveBeenCalledTimes(1);
    relay.reset();
    draw("healthy");
    vi.advanceTimersByTime(600_000);
    expect(restartStream).toHaveBeenCalledTimes(1);
  });

  it("goes to a crowd in shared, slower steps", async () => {
    const { join, draw, posts } = start({ gapMs: () => 60 });
    const crowd = Array.from({ length: 20 }, (_, index) => join(`viewer ${index}`));
    for (let step = 0; step < 10; step += 1) {
      draw(`step ${step}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await vi.waitFor(() => expect(crowd.every(({ picture }) => picture === "step 9")).toBe(true));
    expect(Math.max(...crowd.map(({ headers }) => headers.length))).toBeLessThanOrEqual(4);
    expect(posts.length).toBeLessThan(20);
  });

  it("stops at the door for someone who left", async () => {
    const { relay, join, draw } = start();
    const viewer = join("viewer");
    draw("one");
    relay.leave("viewer");
    await settle();
    draw("two");
    await settle();
    expect(viewer.headers).toHaveLength(0);
  });

  it("names the built-in fonts a page uses and ignores names that are paths", () => {
    const { relay, fonts } = start();
    relay.addResources(resourceBatch(namedFont("/fonts/NotoSans.ttf"), namedFont("/fonts/..%2fsecret"), image("x")));
    expect(fonts).toEqual(["NotoSans.ttf"]);
  });

  it("survives a batch that lies about its length", async () => {
    const { relay, join, draw } = start();
    const batch = resourceBatch(image("whole"), image("cut"));
    relay.addResources(batch.subarray(0, batch.length - 2));
    relay.addResources(Buffer.from([255, 255, 255, 255, 1]));
    draw("page");
    const viewer = join("viewer");
    await settle();
    expect(viewer.resources).toEqual(["whole"]);
    expect(viewer.picture).toBe("page");
  });
});
