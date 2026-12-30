import {
  mixScenes,
  readSharedBrowserFrame,
  splitSharedBrowserBody,
  type SharedBrowserFrameHeader,
} from "@conclave/meeting-core/shared-browser-frame";
import { SceneRenderer, type Picture } from "./scene-renderer";

const LOAD_RETRY_DELAYS_MS = [500, 2_000];
const FIRST_PICTURE_FONT_WAIT_MS = 1_500;
const FONT_RETRY_MS = 15_000;
const MAX_FAILED_DRAWS = 3;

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

  constructor(
    private readonly assetsUrl: string,
    rendererSha256: string,
    private readonly show: (picture: Picture) => void,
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
        this.scenes = null;
        this.failedDraws += 1;
        if (this.failedDraws >= MAX_FAILED_DRAWS) throw error;
        return false;
      }
    });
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
      this.scenes = new SceneRenderer(renderer);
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
    return scenes.draw(bytes, this.show);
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
    this.enqueue(() => this.redrawWithNewFonts()).catch(() => undefined);
  }

  private redrawWithNewFonts(): void {
    const { scenes, scene } = this;
    if (scenes && this.addFonts(scenes) && scene) scenes.draw(scene.bytes, this.show);
  }
}
