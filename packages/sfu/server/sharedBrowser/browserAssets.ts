import { promisify } from "node:util";
import { createGunzip, gzip } from "node:zlib";
import type { Express, Request, Response } from "express";
import { MAX_RENDERERS } from "./engineProtocol.js";
import { FONT_NAME } from "./resourceBatch.js";

const compress = promisify(gzip);

const FONT_SOURCE = "https://kitesurf.dev/rbi/fonts/";
const FONT_TIMEOUT_MS = 20_000;
const MAX_FONT_BYTES = 16 * 1024 * 1024;
const MAX_KEPT_FONT_BYTES = 48 * 1024 * 1024;
const MAX_FONT_NAMES = 256;
const RENDERER_NAME = /^([0-9a-f]{64})\.wasm$/;

type FetchLike = (url: string, init: RequestInit) => Promise<globalThis.Response>;

const readLimited = async (response: globalThis.Response, limit: number): Promise<Buffer> => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > limit) throw new Error("The font is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

export class BrowserAssets {
  private readonly renderers = new Map<string, Buffer>();
  private readonly fontNames = new Set<string>();
  private readonly fonts = new Map<string, Buffer>();
  private readonly loading = new Map<string, Promise<Buffer>>();

  constructor(private readonly fetchFont: FetchLike = fetch) {}

  addRenderer(sha256: string, compressed: Uint8Array): void {
    this.renderers.set(sha256, Buffer.from(compressed));
    for (const old of this.renderers.keys()) {
      if (this.renderers.size <= MAX_RENDERERS) return;
      this.renderers.delete(old);
    }
  }

  allowFont(name: string): void {
    if (this.fontNames.size < MAX_FONT_NAMES && FONT_NAME.test(name)) this.fontNames.add(name);
  }

  serve(app: Express): void {
    app.get("/browser/renderer/:name", (req, res) => {
      const hash = RENDERER_NAME.exec(req.params.name)?.[1];
      const renderer = hash ? this.renderers.get(hash) : undefined;
      if (renderer) this.send(req, res, renderer, "application/wasm");
      else res.status(404).end();
    });
    app.get("/browser/fonts/:name", async (req, res) => {
      const { name } = req.params;
      if (!this.fontNames.has(name)) {
        res.status(404).end();
        return;
      }
      const font = await this.font(name).catch(() => null);
      if (font) this.send(req, res, font, "application/octet-stream");
      else res.status(502).end();
    });
  }

  private font(name: string): Promise<Buffer> {
    const kept = this.fonts.get(name);
    if (kept) {
      this.fonts.delete(name);
      this.fonts.set(name, kept);
      return Promise.resolve(kept);
    }
    const loading = this.loading.get(name) ?? this.load(name).finally(() => this.loading.delete(name));
    this.loading.set(name, loading);
    return loading;
  }

  private async load(name: string): Promise<Buffer> {
    const response = await this.fetchFont(FONT_SOURCE + name, {
      redirect: "error",
      signal: AbortSignal.timeout(FONT_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`The font answered ${response.status}`);
    const font = await compress(await readLimited(response, MAX_FONT_BYTES));
    this.fonts.set(name, font);
    let keptBytes = [...this.fonts.values()].reduce((sum, { length }) => sum + length, 0);
    for (const [old, { length }] of this.fonts) {
      if (keptBytes <= MAX_KEPT_FONT_BYTES) break;
      this.fonts.delete(old);
      keptBytes -= length;
    }
    return font;
  }

  private send(req: Request, res: Response, compressed: Buffer, contentType: string): void {
    res.set({
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
    });
    res.vary("Accept-Encoding");
    if (req.acceptsEncodings("gzip")) {
      res.set({ "Content-Encoding": "gzip", "Content-Length": String(compressed.length) });
      res.end(compressed);
      return;
    }
    const plain = createGunzip();
    plain.pipe(res);
    plain.end(compressed);
  }
}
