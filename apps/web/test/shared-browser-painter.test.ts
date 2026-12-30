import { gzipSync } from "node:zlib";
import {
  mixScenes,
  packSharedBrowserFrame,
  type SharedBrowserFrameHeader,
} from "@conclave/meeting-core/shared-browser-frame";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScenePainter } from "../src/app/lib/shared-browser/scene-painter";
import type { Picture } from "../src/app/lib/shared-browser/scene-renderer";

const engine = vi.hoisted(() => ({
  copies: [] as { resources: string[]; fonts: string[] }[],
  drawn: [] as string[],
  wantedFonts: [] as string[],
  isBroken: false,
}));

vi.mock("../src/app/lib/shared-browser/scene-renderer", () => ({
  SceneRenderer: class {
    private readonly copy = { resources: [] as string[], fonts: [] as string[] };
    constructor() {
      engine.copies.push(this.copy);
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
    draw(scene: Uint8Array) {
      if (engine.isBroken) throw new Error("unreachable");
      engine.drawn.push(Buffer.from(scene).toString());
      return true;
    }
  },
}));

const EMPTY_MODULE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const SHA = "b".repeat(64);

let requests: string[];
let answer: (path: string) => Promise<Response>;
let painter: ScenePainter;

const wasm = () => new Response(EMPTY_MODULE, { headers: { "Content-Type": "application/wasm" } });

beforeEach(() => {
  Object.assign(engine, { copies: [], drawn: [], wantedFonts: [], isBroken: false });
  requests = [];
  answer = async (path) => (path.endsWith(".wasm") ? wasm() : new Response("font"));
  vi.stubGlobal("fetch", (url: string) => {
    const { origin, pathname } = new URL(url);
    expect(origin).toBe("http://sfu.example");
    requests.push(pathname);
    return answer(pathname);
  });
  painter = new ScenePainter("http://sfu.example", SHA, (_picture: Picture) => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const frame = (
  scene: string | Uint8Array,
  header: Partial<SharedBrowserFrameHeader> = {},
  resources = "",
) => {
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
const change = (from: string, to: string) => mixScenes(Buffer.from(from), Buffer.from(to));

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
  const late = new ScenePainter("http://sfu.example", SHA, () => undefined);
  const drawing = late.paint(frame("scene one", { isReset: true }));
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(drawing).resolves.toBe(true);
  expect(tries).toBe(3);
});
