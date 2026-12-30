import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserAssets } from "../server/sharedBrowser/browserAssets.js";

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

const serve = async (fetchFont = vi.fn(async (_url: string) => new Response("font bytes"))) => {
  const assets = new BrowserAssets(fetchFont);
  const app = express();
  assets.serve(app);
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { assets, fetchFont, get: (path: string, init?: RequestInit) => fetch(origin + path, init) };
};

const hash = "a".repeat(64);

describe("what the page needs to be drawn", () => {
  it("serves a renderer by its hash, for good", async () => {
    const { assets, get } = await serve();
    assets.addRenderer(hash, gzipSync("wasm bytes"));
    const answer = await get(`/browser/renderer/${hash}.wasm`);
    expect(await answer.text()).toBe("wasm bytes");
    expect(answer.headers.get("content-type")).toBe("application/wasm");
    expect(answer.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect((await get(`/browser/renderer/${"b".repeat(64)}.wasm`)).status).toBe(404);
  });

  it("fetches a font once, however many people ask", async () => {
    const { assets, fetchFont, get } = await serve();
    assets.allowFont("NotoSans.ttf");
    const answers = await Promise.all(Array.from({ length: 5 }, () => get("/browser/fonts/NotoSans.ttf")));
    await get("/browser/fonts/NotoSans.ttf");
    expect(await Promise.all(answers.map((answer) => answer.text()))).toEqual(Array(5).fill("font bytes"));
    expect(fetchFont.mock.calls.map(([url]) => url)).toEqual(["https://kitesurf.dev/rbi/fonts/NotoSans.ttf"]);
  });

  it("serves people whose client takes no compression", async () => {
    const { assets, get } = await serve();
    assets.allowFont("NotoSans.ttf");
    const answer = await get("/browser/fonts/NotoSans.ttf", { headers: { "Accept-Encoding": "identity" } });
    expect(answer.headers.get("content-encoding")).toBeNull();
    expect(await answer.text()).toBe("font bytes");
  });

  it("is no way to fetch anything a page did not ask for", async () => {
    const { assets, fetchFont, get } = await serve();
    assets.allowFont("../../secret");
    assets.allowFont("https:evil.example");
    for (const name of ["NotoSans.ttf", "..%2f..%2fsecret", "https:evil.example"]) {
      expect((await get(`/browser/fonts/${name}`)).status).toBe(404);
    }
    expect(fetchFont).not.toHaveBeenCalled();
  });

  it("gives up on a font that is missing or far too large, and tries again later", async () => {
    const huge = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(1024 * 1024)),
    });
    const answers = [new Response(null, { status: 404 }), new Response(huge), new Response("font bytes")];
    const { assets, get } = await serve(vi.fn(async () => answers.shift()!));
    assets.allowFont("NotoSans.ttf");
    expect((await get("/browser/fonts/NotoSans.ttf")).status).toBe(502);
    expect((await get("/browser/fonts/NotoSans.ttf")).status).toBe(502);
    expect((await get("/browser/fonts/NotoSans.ttf")).status).toBe(200);
  });
});
