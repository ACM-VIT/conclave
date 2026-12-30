import type { SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import {
  mixScenes,
  readSharedBrowserFrame,
  splitSharedBrowserBody,
  type SharedBrowserFrameHeader,
} from "@conclave/meeting-core/shared-browser-frame";
import { fitPage } from "./page-geometry";
import type { PictureRoom } from "./painter-messages";
import { cutScene, sceneSize, type SceneArea } from "./scene-area";
import { SceneRenderer, type Picture } from "./scene-renderer";

const LOAD_RETRY_DELAYS_MS = [500, 2_000];
const FIRST_PICTURE_FONT_WAIT_MS = 1_500;
const FONT_RETRY_MS = 15_000;
const MAX_FAILED_DRAWS = 3;
const MAX_PICTURE_SIDE = 4_096;
const MAX_PICTURE_PIXELS = 8_000_000;
const SMOOTH_DRAW_MS = 50;
const MOVING_DETAIL = [1, 0.75, 0.5];
const ROOM_TO_SHARPEN = 1.5;
const SHARPEN_AFTER_MS = 200;
const ROUNDING = 0.5;
const SHARP_IMAGE_BYTES = 24 * 1024 * 1024;

export type PictureFrame = {
  showPage: (picture: Picture, page: SharedBrowserPageSize) => void;
  showCloseUp: (picture: Picture, area: SceneArea) => void;
  hideCloseUp: () => void;
  lost: () => void;
};

export type Look = { room: PictureRoom; closeUp: SceneArea | null };

const pixelsIn = ({ width, height, scale }: SceneArea) => width * height * scale * scale;

const withDetail = (area: SceneArea, detail: number): SceneArea => ({ ...area, scale: area.scale * detail });

const withinLimits = (area: SceneArea): SceneArea => ({
  ...area,
  scale: Math.min(
    area.scale,
    MAX_PICTURE_SIDE / area.width,
    MAX_PICTURE_SIDE / area.height,
    Math.sqrt(MAX_PICTURE_PIXELS / (area.width * area.height)),
  ),
});

const wholePage = (page: SharedBrowserPageSize, room: PictureRoom): SceneArea =>
  withinLimits({ left: 0, top: 0, ...page, scale: fitPage({ left: 0, top: 0, ...room }, page).scale });

const isOnPage = ({ left, top, width, height }: SceneArea, page: SharedBrowserPageSize) =>
  left + width <= page.width + ROUNDING && top + height <= page.height + ROUNDING;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const load = async (url: string): Promise<Response> => {
  for (const delayMs of [...LOAD_RETRY_DELAYS_MS, null]) {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) return response;
    if (delayMs !== null) await wait(delayMs);
  }
  throw new Error("A part of the shared browser did not load");
};

const unzip = async (bytes: Uint8Array): Promise<Uint8Array> => {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

export class ScenePainter {
  private readonly renderer: Promise<WebAssembly.Module>;
  private readonly fonts = new Map<string, Uint8Array>();
  private readonly fontLoads = new Map<string, Promise<void>>();
  private scenes: SceneRenderer | null = null;
  private scene: { id: number; bytes: Uint8Array } | null = null;
  private work: Promise<unknown> = Promise.resolve();
  private failedDraws = 0;
  private look: Look | null = null;
  private shown: { scene: Uint8Array; scale: number } | null = null;
  private msPerPixel = 0;
  private detail = 1;
  private isPlain = false;
  private sharpenTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly assetsUrl: string,
    rendererSha256: string,
    private readonly frame: PictureFrame,
  ) {
    this.renderer = WebAssembly.compileStreaming(
      load(new URL(`/browser/renderer/${rendererSha256}.wasm`, assetsUrl).href),
    );
    this.renderer.catch(() => undefined);
  }

  paint(message: Uint8Array): Promise<boolean> {
    return this.enqueue(async () => {
      const renderer = await this.renderer;
      try {
        const isDrawn = await this.apply(message, renderer);
        if (isDrawn) this.failedDraws = 0;
        return isDrawn;
      } catch (error) {
        this.startOverPlainly();
        this.failedDraws += 1;
        if (this.failedDraws >= MAX_FAILED_DRAWS) throw error;
        return false;
      }
    });
  }

  lookAt(look: Look): void {
    this.look = look;
    this.drawAgain();
  }

  private enqueue<Result>(task: () => Promise<Result> | Result): Promise<Result> {
    const result = this.work.then(task);
    this.work = result.catch(() => undefined);
    return result;
  }

  private async apply(message: Uint8Array, renderer: WebAssembly.Module): Promise<boolean> {
    const frame = readSharedBrowserFrame(message);
    if (!frame) return false;
    const { header, compressedBody } = frame;
    const parts = splitSharedBrowserBody(header, await unzip(compressedBody));
    if (!parts) return false;
    if (header.isReset) {
      this.scenes = new SceneRenderer(renderer, this.isPlain ? 0 : SHARP_IMAGE_BYTES);
      this.scene = null;
    }
    const { scenes } = this;
    if (!scenes) return false;
    if (parts.resources.length > 0) {
      scenes.addResources(parts.resources);
      this.addFonts(scenes);
    }
    if (parts.scene.length === 0) return true;
    const bytes = this.nextScene(header, parts.scene);
    if (!bytes) return false;
    if (!this.scene) {
      await Promise.race([Promise.all(this.fontLoads.values()), wait(FIRST_PICTURE_FONT_WAIT_MS)]);
      this.addFonts(scenes);
    }
    this.scene = { id: header.sceneId, bytes };
    return this.draw(true);
  }

  private draw(isMoving: boolean): boolean {
    const { scenes, scene } = this;
    if (!scenes || !scene) return false;
    const look = this.isPlain ? null : this.look;
    clearTimeout(this.sharpenTimer);
    const page = sceneSize(scene.bytes);
    const whole = look ? wholePage(page, look.room) : { left: 0, top: 0, ...page, scale: 1 };
    const closeUp = look?.closeUp && isOnPage(look.closeUp, page) ? withinLimits(look.closeUp) : null;
    this.detail = isMoving && look ? this.smoothDetail(pixelsIn(whole) + (closeUp ? pixelsIn(closeUp) : 0)) : 1;
    if (this.detail < 1) this.sharpenTimer = setTimeout(() => this.drawAgain(), SHARPEN_AFTER_MS);
    this.drawPage(scenes, scene.bytes, withDetail(whole, this.detail));
    if (!closeUp || !this.drawCloseUp(scenes, scene.bytes, withDetail(closeUp, this.detail))) this.frame.hideCloseUp();
    return true;
  }

  private smoothDetail(pixels: number): number {
    const isSmooth = (detail: number) => {
      const isSharper = detail > this.detail;
      return this.msPerPixel * pixels * detail ** 2 * (isSharper ? ROOM_TO_SHARPEN : 1) <= SMOOTH_DRAW_MS;
    };
    return MOVING_DETAIL.find(isSmooth) ?? Math.min(...MOVING_DETAIL);
  }

  private drawPage(scenes: SceneRenderer, scene: Uint8Array, area: SceneArea): void {
    if (this.shown?.scene === scene && this.shown.scale === area.scale) return;
    this.timed(area, () =>
      scenes.draw(area.scale === 1 ? scene : (cutScene(scene, area) ?? scene), (picture) => this.frame.showPage(picture, sceneSize(scene))),
    );
    this.shown = { scene, scale: area.scale };
  }

  private drawCloseUp(scenes: SceneRenderer, scene: Uint8Array, area: SceneArea): boolean {
    const cut = cutScene(scene, area);
    if (!cut) return false;
    this.timed(area, () => scenes.draw(cut, (picture) => this.frame.showCloseUp(picture, area)));
    return true;
  }

  private timed(area: SceneArea, draw: () => boolean): void {
    const startedAt = performance.now();
    if (!draw()) throw new Error("The renderer drew nothing");
    const msPerPixel = (performance.now() - startedAt) / pixelsIn(area);
    this.msPerPixel = this.msPerPixel === 0 ? msPerPixel : (this.msPerPixel + msPerPixel) / 2;
  }

  private drawAgain(): void {
    this.redraw(() => this.draw(false));
  }

  private redraw(task: () => unknown): void {
    this.enqueue(task).catch(() => {
      this.startOverPlainly();
      this.frame.lost();
    });
  }

  private startOverPlainly(): void {
    clearTimeout(this.sharpenTimer);
    this.scenes = null;
    this.shown = null;
    this.isPlain = true;
    this.frame.hideCloseUp();
  }

  private nextScene(header: SharedBrowserFrameHeader, received: Uint8Array): Uint8Array | null {
    if (!header.isChange) return received;
    const { scene } = this;
    if (scene?.id !== header.baseSceneId || scene.bytes.length !== received.length) return null;
    return mixScenes(scene.bytes, received);
  }

  private addFonts(scenes: SceneRenderer): boolean {
    let hasNewFont = false;
    for (const path of scenes.missingFonts()) {
      const font = this.fonts.get(path);
      if (font) {
        scenes.addFont(path, font);
        hasNewFont = true;
      } else if (!this.fontLoads.has(path)) {
        this.fontLoads.set(path, this.loadFont(path));
      }
    }
    return hasNewFont;
  }

  private async loadFont(path: string): Promise<void> {
    const name = encodeURIComponent(path.split("/").at(-1) ?? "");
    const url = new URL(`/browser/fonts/${name}`, this.assetsUrl).href;
    const font = await load(url)
      .then((response) => response.arrayBuffer())
      .catch(() => null);
    if (!font) {
      void wait(FONT_RETRY_MS).then(() => {
        this.fontLoads.delete(path);
        this.askForMissingFonts();
      });
      return;
    }
    this.fonts.set(path, new Uint8Array(font));
    this.askForMissingFonts();
  }

  private askForMissingFonts(): void {
    this.redraw(() => this.redrawWithNewFonts());
  }

  private redrawWithNewFonts(): void {
    if (!this.scenes || !this.addFonts(this.scenes)) return;
    this.shown = null;
    this.draw(false);
  }
}
