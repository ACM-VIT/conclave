import { gzipSync } from "node:zlib";
import {
  mixScenes,
  packSharedBrowserFrame,
  type SharedBrowserFrameHeader,
} from "@conclave/meeting-core/shared-browser-frame";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScenePainter } from "../src/app/lib/shared-browser/scene-painter";
import type { Picture } from "../src/app/lib/shared-browser/scene-renderer";
import { readScene, writeScene } from "./support/shared-browser-scene";

const engine = vi.hoisted(() => ({
  copies: [] as { resources: string[]; fonts: string[] }[],
  drawn: [] as string[],
  scenes: [] as Uint8Array[],
  imageRooms: [] as number[],
  wantedFonts: [] as string[],
  isBroken: false,
  isSilent: false,
  drawMs: 0,
  now: 0,
}));

vi.mock("../src/app/lib/shared-browser/scene-renderer", () => ({
  SceneRenderer: class {
    private readonly copy = { resources: [] as string[], fonts: [] as string[] };
    constructor(_module: WebAssembly.Module, sharpImageRoom: number) {
      engine.copies.push(this.copy);
      engine.imageRooms.push(sharpImageRoom);
    }
    addResources(batch: Uint8Array) {
      this.copy.resources.push(Buffer.from(batch).toString());
    }
    missingFonts() {
      return engine.wantedFonts.filter((font) => !this.copy.fonts.includes(font));
    }
    addFont(path: string) {
      this.copy.fonts.push(path);
    }
    draw(scene: Uint8Array, show: (picture: Picture) => void) {
      if (engine.isBroken) throw new Error("unreachable");
      if (engine.isSilent) return false;
      const { width, height, name } = readScene(scene);
      engine.drawn.push(name);
      engine.scenes.push(scene);
      engine.now += engine.drawMs;
      show({ width, height, pixels: new Uint8ClampedArray() });
      return true;
    }
  },
}));

const EMPTY_MODULE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const SHA = "b".repeat(64);
const MOVED_LAYER = new Uint8Array([2, 0, 2, 0, 0, 0, 0, 8, 0, 8, 0, 3]);

let requests: string[];
let answer: (path: string) => Promise<Response>;
let painter: ScenePainter;
let shown: string[];

const pictures = {
  showPage: ({ width, height }: Picture, page: { width: number; height: number }) =>
    void shown.push(`page ${page.width}x${page.height} in ${width}x${height}`),
  showCloseUp: ({ width, height }: Picture) => void shown.push(`close-up in ${width}x${height}`),
  hideCloseUp: () => void shown.push("no close-up"),
  lost: () => void shown.push("lost"),
};

const wasm = () => new Response(EMPTY_MODULE, { headers: { "Content-Type": "application/wasm" } });

beforeEach(() => {
  Object.assign(engine, { copies: [], drawn: [], scenes: [], imageRooms: [], wantedFonts: [], isBroken: false, isSilent: false, drawMs: 0, now: 0 });
  requests = [];
  answer = async (path) => (path.endsWith(".wasm") ? wasm() : new Response("font"));
  vi.stubGlobal("fetch", (url: string) => {
    const { origin, pathname } = new URL(url);
    expect(origin).toBe("http://sfu.example");
    requests.push(pathname);
    return answer(pathname);
  });
  shown = [];
  vi.spyOn(performance, "now").mockImplementation(() => engine.now);
  painter = new ScenePainter("http://sfu.example", SHA, pictures);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const frame = (
  given: string | Uint8Array,
  header: Partial<SharedBrowserFrameHeader> = {},
  resources = "",
) => {
  const scene = typeof given === "string" ? writeScene({ name: given }) : given;
  const body = Buffer.concat([Buffer.from(resources), Buffer.from(scene)]);
  return packSharedBrowserFrame(
    {
      isReset: false,
      isChange: false,
      width: 1280,
      height: 800,
      sceneId: 1,
      baseSceneId: 0,
      resourcesLength: Buffer.byteLength(resources),
      sceneLength: body.length - Buffer.byteLength(resources),
      ...header,
    },
    gzipSync(body),
  );
};
const passTimeUntil = async (isDone: () => boolean): Promise<void> => {
  while (!isDone()) {
    await vi.advanceTimersByTimeAsync(100);
    await new Promise((resolve) => setImmediate(resolve));
  }
};
const change = (from: string, to: string) => mixScenes(writeScene({ name: from }), writeScene({ name: to }));

it("draws a full scene and then the changes made to it", async () => {
  await expect(painter.paint(frame("scene one", { isReset: true }, "images"))).resolves.toBe(true);
  await expect(
    painter.paint(frame(change("scene one", "scene two"), { isChange: true, sceneId: 2, baseSceneId: 1 })),
  ).resolves.toBe(true);
  expect(engine.drawn).toEqual(["scene one", "scene two"]);
  expect(engine.copies).toEqual([{ resources: ["images"], fonts: [] }]);
  expect(requests).toEqual([`/browser/renderer/${SHA}.wasm`]);
});

it("refuses a change to a scene it does not have, so it is sent everything again", async () => {
  await expect(painter.paint(frame("scene one"))).resolves.toBe(false);
  await painter.paint(frame("scene one", { isReset: true }));
  await expect(
    painter.paint(frame(change("scene six", "scene two"), { isChange: true, sceneId: 7, baseSceneId: 6 })),
  ).resolves.toBe(false);
  await expect(painter.paint(new Uint8Array([9, 9, 9]))).resolves.toBe(false);
  expect(engine.drawn).toEqual(["scene one"]);
});

it("starts a new page without the images of the last one", async () => {
  await painter.paint(frame("scene one", { isReset: true }, "old images"));
  await painter.paint(frame("scene two", { isReset: true, sceneId: 2 }, "new images"));
  expect(engine.copies.map(({ resources }) => resources)).toEqual([["old images"], ["new images"]]);
});

it("has the page's fonts before the first picture and keeps them for the next page", async () => {
  engine.wantedFonts = ["/fonts/Kite Sans.ttf"];
  await painter.paint(frame("scene one", { isReset: true }, "text"));
  expect(engine.drawn).toEqual(["scene one"]);
  expect(engine.copies[0]?.fonts).toEqual(["/fonts/Kite Sans.ttf"]);

  await painter.paint(frame("scene two", { isReset: true, sceneId: 2 }, "text"));
  expect(engine.copies[1]?.fonts).toEqual(["/fonts/Kite Sans.ttf"]);
  expect(requests.filter((path) => path.startsWith("/browser/fonts/"))).toEqual(["/browser/fonts/Kite%20Sans.ttf"]);
});

it("shows the page without a font that is slow, then draws it again when it comes", async () => {
  await painter.paint(frame("scene zero", { isReset: true }));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  engine.wantedFonts = ["/fonts/big.ttf"];
  let deliver = (_font: Response) => undefined as void;
  answer = () => new Promise((resolve) => (deliver = resolve));
  const first = painter.paint(frame("scene one", { isReset: true, sceneId: 2 }, "text"));
  let isDrawn: boolean | null = null;
  void first.then((result) => (isDrawn = result));
  await passTimeUntil(() => isDrawn !== null);
  expect(isDrawn).toBe(true);
  expect(engine.drawn).toEqual(["scene zero", "scene one"]);

  deliver(new Response("font"));
  await vi.waitFor(() => expect(engine.drawn).toEqual(["scene zero", "scene one", "scene one"]));
  expect(engine.copies[1]?.fonts).toEqual(["/fonts/big.ttf"]);
});

it("asks for a font again after it could not be loaded", async () => {
  await painter.paint(frame("scene zero", { isReset: true }));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  engine.wantedFonts = ["/fonts/late.ttf"];
  answer = async () => new Response("busy", { status: 503 });
  const drawing = painter.paint(frame("scene one", { isReset: true, sceneId: 2 }, "text"));
  let isDrawn: boolean | null = null;
  void drawing.then((result) => (isDrawn = result));
  const fontRequests = () => requests.filter((path) => path.startsWith("/browser/fonts/")).length;
  await passTimeUntil(() => isDrawn !== null && fontRequests() === 3);
  expect(isDrawn).toBe(true);
  expect(engine.copies[1]?.fonts).toEqual([]);

  answer = async () => new Response("font");
  await passTimeUntil(() => engine.copies[1]?.fonts.length === 1);
  expect(engine.copies[1]?.fonts).toEqual(["/fonts/late.ttf"]);
  expect(engine.drawn.at(-1)).toBe("scene one");
});

it("asks for everything again after a failed drawing and gives up at the third", async () => {
  engine.isBroken = true;
  await expect(painter.paint(frame("scene one", { isReset: true }))).resolves.toBe(false);
  engine.isBroken = false;
  await expect(painter.paint(frame("scene one", { isReset: true }))).resolves.toBe(true);

  engine.isBroken = true;
  await expect(painter.paint(frame("scene one", { isReset: true }))).resolves.toBe(false);
  await expect(painter.paint(frame("scene one", { isReset: true }))).resolves.toBe(false);
  await expect(painter.paint(frame("scene one", { isReset: true }))).rejects.toThrow();
});

it("tries again when the renderer does not load at once", async () => {
  vi.useFakeTimers();
  let tries = 0;
  answer = async () => {
    tries += 1;
    return tries < 3 ? new Response("busy", { status: 503 }) : wasm();
  };
  const late = new ScenePainter("http://sfu.example", SHA, pictures);
  const drawing = late.paint(frame("scene one", { isReset: true }));
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(drawing).resolves.toBe(true);
  expect(tries).toBe(3);
});

it("draws the page with as many pixels as the screen has for it", async () => {
  painter.lookAt({ room: { width: 2560, height: 2000 }, closeUp: null });
  await painter.paint(frame("scene one", { isReset: true }));
  painter.lookAt({ room: { width: 640, height: 2000 }, closeUp: null });
  await vi.waitFor(() => expect(shown.filter((line) => line.startsWith("page"))).toEqual([
    "page 1280x800 in 2560x1600",
    "page 1280x800 in 640x400",
  ]));
});

it("never makes a picture too large to hold", async () => {
  painter.lookAt({ room: { width: 100_000, height: 100_000 }, closeUp: null });
  await painter.paint(frame("scene one", { isReset: true }));
  const [, width, height] = /in (\d+)x(\d+)/.exec(shown[0]) ?? [];
  expect(Number(width) * Number(height)).toBeLessThan(8_010_000);
  expect(Number(width)).toBeGreaterThan(3_000);
});

it("draws the part someone zoomed to on its own and leaves the rest as it is", async () => {
  await painter.paint(frame("scene one", { isReset: true }));
  painter.lookAt({
    room: { width: 1280, height: 800 },
    closeUp: { left: 100, top: 50, width: 400, height: 300, scale: 3 },
  });
  await vi.waitFor(() => expect(shown.at(-1)).toBe("close-up in 1200x900"));
  expect(shown.filter((line) => line.startsWith("page"))).toHaveLength(1);
  painter.lookAt({ room: { width: 1280, height: 800 }, closeUp: null });
  await vi.waitFor(() => expect(shown.at(-1)).toBe("no close-up"));
});

it("draws a page that is slow to draw roughly while it moves, and sharply once it stops", async () => {
  engine.drawMs = 100;
  painter.lookAt({ room: { width: 2560, height: 1600 }, closeUp: null });
  await painter.paint(frame("scene one", { isReset: true }));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  shown.length = 0;
  for (const sceneId of [2, 3]) {
    const drawing = painter.paint(frame(`scene ${sceneId}`, { sceneId }));
    let isDone = false;
    void drawing.then(() => (isDone = true));
    while (!isDone) await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(100);
  }
  const pages = () => shown.filter((line) => line.startsWith("page"));
  expect(pages()).toEqual(["page 1280x800 in 1280x800", "page 1280x800 in 1280x800"]);
  await vi.advanceTimersByTimeAsync(200);
  expect(pages().at(-1)).toBe("page 1280x800 in 2560x1600");
});

it("still shows a page whose commands it cannot scale", async () => {
  painter.lookAt({ room: { width: 2560, height: 1600 }, closeUp: { left: 0, top: 0, width: 9, height: 9, scale: 9 } });
  await expect(painter.paint(frame(writeScene({ name: "scene one", version: 99 }), { isReset: true }))).resolves.toBe(true);
  expect(shown).toEqual(["page 1280x800 in 1280x800", "no close-up"]);
});

it("draws the page exactly as it came after the renderer failed at a sharp picture, also when that is slow", async () => {
  painter.lookAt({ room: { width: 2560, height: 1600 }, closeUp: null });
  engine.isBroken = true;
  await expect(painter.paint(frame("scene one", { isReset: true }))).resolves.toBe(false);
  engine.isBroken = false;
  engine.drawMs = 600;
  shown.length = 0;
  for (const sceneId of [1, 2, 3]) {
    const scene = writeScene({ name: `scene ${sceneId}`, commands: MOVED_LAYER });
    await expect(painter.paint(frame(scene, { isReset: sceneId === 1, sceneId }))).resolves.toBe(true);
    expect(engine.scenes.at(-1)).toEqual(scene);
  }
  expect(shown.filter((line) => line.startsWith("page"))).toEqual(Array(3).fill("page 1280x800 in 1280x800"));
  expect(engine.imageRooms).toEqual([24 * 1024 * 1024, 0]);
});

it("stays sharp after the page had almost no room for a moment", async () => {
  painter.lookAt({ room: { width: 2, height: 400 }, closeUp: null });
  await painter.paint(frame(writeScene({ name: "wide page", width: 1920, height: 360 }), { isReset: true }));
  painter.lookAt({ room: { width: 3840, height: 720 }, closeUp: null });
  await vi.waitFor(() => expect(shown.filter((line) => line.startsWith("page"))).toEqual([
    "page 1920x360 in 2x1",
    "page 1920x360 in 3840x720",
  ]));
});

it.each(["isBroken", "isSilent"] as const)("drops the close-up and asks for the page again when drawing a page at rest fails: %s", async (failure) => {
  const room = { width: 1280, height: 800 };
  painter.lookAt({ room, closeUp: { left: 0, top: 0, width: 400, height: 300, scale: 2 } });
  await painter.paint(frame("scene one", { isReset: true }));
  expect(shown.at(-1)).toBe("close-up in 800x600");
  engine[failure] = true;
  painter.lookAt({ room, closeUp: { left: 0, top: 0, width: 200, height: 150, scale: 4 } });
  await vi.waitFor(() => expect(shown.slice(-2)).toEqual(["no close-up", "lost"]));
  engine[failure] = false;
  await expect(painter.paint(frame("scene two", { sceneId: 2 }))).resolves.toBe(false);
  await expect(painter.paint(frame("scene two", { isReset: true, sceneId: 2 }))).resolves.toBe(true);
});

it("shows no close-up of a part the page no longer has, and none too large to hold", async () => {
  const room = { width: 1280, height: 800 };
  painter.lookAt({ room, closeUp: { left: 0, top: 500, width: 1280, height: 300, scale: 4 } });
  await painter.paint(frame("scene one", { isReset: true }));
  expect(shown.at(-1)).toBe("close-up in 4096x960");
  await painter.paint(frame(writeScene({ name: "scene two", height: 600 }), { sceneId: 2 }));
  expect(shown.slice(-2)).toEqual(["page 1280x600 in 1280x600", "no close-up"]);
});
