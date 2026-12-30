import { afterEach, describe, expect, it, vi } from "vitest";
import { renderer, sceneBytes, startFakeKitesurf } from "@conclave/shared-browser/test-fixtures";
import { EngineLink } from "../server/sharedBrowser/engineLink.js";
import { KitesurfBrowsers } from "../server/sharedBrowser/kitesurfBrowsers.js";
import type { EngineNews, FromEngine, ToEngine } from "../server/sharedBrowser/engineProtocol.js";
import { BrowserViewer } from "./support/browserViewer.js";

const cleanUps: (() => void)[] = [];

afterEach(() => {
  cleanUps.splice(0).forEach((cleanUp) => cleanUp());
});

const start = async () => {
  const kitesurf = await startFakeKitesurf({ after: (cleanUp) => cleanUps.push(cleanUp) });
  const news: EngineNews[] = [];
  const lost: string[] = [];
  const engine = new EngineLink(
    () => ({ accountId: "a", apiToken: "t", baseUrl: kitesurf.baseUrl, timeoutMs: 2_000, idleTimeoutMs: 60_000 }),
    { onNews: (item) => news.push(item), onLost: (reason) => lost.push(reason) },
  );
  cleanUps.push(() => engine.close());
  const launch = () =>
    engine.ask({ type: "launch", room: "room", launch: 1, address: "https://example.com/", size: { width: 1280, height: 720 } });
  return { kitesurf, news, lost, engine, launch };
};

describe("the engine on its own thread", () => {
  it("carries a picture and the renderer to the main thread", async () => {
    const { kitesurf, news, engine, launch } = await start();
    await launch();
    engine.order({ type: "join", room: "room", viewer: "viewer" });
    kitesurf.emitScene(sceneBytes("over the wire"));
    const viewer = new BrowserViewer();
    await vi.waitFor(() => {
      const frame = news.find((item) => item.type === "frame");
      expect(frame).toBeDefined();
      if (frame?.type === "frame") viewer.receive(frame.message);
    });
    expect(viewer.picture).toContain("over the wire");
    await vi.waitFor(() => {
      const shared = news.find((item) => item.type === "rendererFile");
      expect(shared?.type === "rendererFile" && shared.compressed.length).toBeGreaterThan(renderer.length / 2);
    });
  }, 20_000);

  it("passes on why a page did not open", async () => {
    const { kitesurf, launch } = await start();
    kitesurf.refuse(true);
    await expect(launch()).rejects.toThrow();
  }, 20_000);

  it("fails the open questions when it is stopped", async () => {
    const { engine, launch } = await start();
    const launching = launch();
    engine.close();
    await expect(launching).rejects.toThrow("The shared browser engine stopped");
  }, 20_000);
});

it("closes a page whose launch took too long, so the room can share again", async () => {
  vi.useFakeTimers();
  cleanUps.push(() => vi.useRealTimers());
  const posted: ToEngine[] = [];
  const settings = { accountId: "a", apiToken: "t", timeoutMs: 2_000, idleTimeoutMs: 60_000 };
  const browsers = new KitesurfBrowsers(() => settings, undefined, () => ({
    post: (message) => posted.push(message),
    hangUp: () => undefined,
  }));
  const launching = browsers.launch({
    channelId: "room",
    roomId: "room",
    url: "https://example.com/",
    size: { width: 1280, height: 720 },
    controllerUserId: "host",
    announce: () => undefined,
    tellViewers: () => undefined,
    onSeatsChanged: () => () => undefined,
  });
  const failure = expect(launching).rejects.toThrow("did not answer in time");
  await vi.advanceTimersByTimeAsync(60_000);
  await failure;
  expect(browsers.has("room")).toBe(false);
  expect(posted.map(({ type }) => type)).toEqual(["launch", "close"]);
});

it("ignores late news of a closed browser once the room shares again", async () => {
  const launches: number[] = [];
  let tell: (message: FromEngine) => void = () => undefined;
  const settings = { accountId: "a", apiToken: "t", timeoutMs: 2_000, idleTimeoutMs: 60_000 };
  const browsers = new KitesurfBrowsers(() => settings, undefined, (_settings, { onMessage }) => {
    tell = onMessage;
    return {
      post: (message) => {
        if (!("call" in message)) return;
        if (message.type === "launch") launches.push(message.launch);
        onMessage({ type: "answer", call: message.call, value: undefined });
      },
      hangUp: () => undefined,
    };
  });
  const share = (url: string) =>
    browsers.launch({
      channelId: "room",
      roomId: "room",
      url,
      size: { width: 1280, height: 720 },
      controllerUserId: "host",
      announce: () => undefined,
      tellViewers: () => undefined,
      onSeatsChanged: () => () => undefined,
    });
  await share("https://first.example/");
  await browsers.close("room");
  await share("https://second.example/");
  const [first, second] = launches;
  const old = { url: "https://first.example/", title: "First", loading: false, canGoBack: false, canGoForward: false };
  tell({ type: "facts", room: "room", launch: first, facts: old });
  tell({ type: "status", room: "room", launch: first, status: "failed" });
  tell({ type: "idle", room: "room", launch: first });
  expect(browsers.state("room")).toMatchObject({ url: "https://second.example/", page: { status: "starting" } });
  tell({ type: "status", room: "room", launch: second, status: "live" });
  expect(browsers.state("room")).toMatchObject({ page: { status: "live" } });
});
