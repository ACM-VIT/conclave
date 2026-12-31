import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { KitesurfSession, type KitesurfStatus } from "../src/kitesurf/kitesurfSession.js";
import type { PageFacts } from "../src/kitesurf/kitesurfPage.js";
import { renderer, sceneBytes, startFakeKitesurf, until } from "./support/fakeKitesurf.js";

type Kitesurf = Awaited<ReturnType<typeof startFakeKitesurf>>;

const share = (t: TestContext, kitesurf: Kitesurf, { idleTimeoutMs = 60_000, retryDelaysMs = [0, 5, 5, 5] } = {}) => {
    const seen = {
        statuses: [] as KitesurfStatus[],
        scenes: [] as string[],
        resources: [] as string[],
        facts: [] as PageFacts[],
        resets: 0,
        idle: 0,
        readRenderer: null as (() => Promise<Buffer>) | null,
    };
    const session = new KitesurfSession({
        api: kitesurf.api,
        address: "https://example.com/",
        size: { width: 1280, height: 720 },
        idleTimeoutMs,
        retryDelaysMs,
        events: {
            onStatus: (status) => seen.statuses.push(status),
            onReset: () => (seen.resets += 1),
            onResources: (batch) => seen.resources.push(batch.toString()),
            onScene: ({ bytes }) => seen.scenes.push(bytes.subarray(16).toString()),
            onFacts: (facts) => seen.facts.push(facts),
            onRenderer: async (_sha256, read) => {
                seen.readRenderer = read;
                await read();
            },
            onIdle: () => (seen.idle += 1),
            onProblem: () => undefined,
        },
    });
    t.after(() => session.close());
    return { session, seen };
};

test("opens the address in one page and passes its scenes on once", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf);
    await session.start();

    assert.deepEqual(kitesurf.connections, [
        { path: "/browser-run/devtools/browser?browser=kitesurf", authorization: "Bearer secret-token" },
    ]);
    assert.deepEqual(kitesurf.requests, []);
    await until(() => kitesurf.sent("Page.navigate").length === 1, "the navigation");
    assert.deepEqual(kitesurf.sent("Page.navigate"), [{ url: "https://example.com/" }]);

    kitesurf.emitResources(Buffer.from("fonts"));
    kitesurf.emitScene(sceneBytes("one"));
    kitesurf.emitScene(sceneBytes("one"));
    kitesurf.emitScene(sceneBytes("two"));
    await until(() => seen.scenes.length === 2, "two scenes");
    assert.deepEqual(seen.scenes, ["one", "two"]);
    assert.deepEqual(seen.resources, ["fonts"]);
    await until(() => kitesurf.sent("Kitesurf.sceneFrameAck").length === 3, "an ack for every frame");

    kitesurf.emitReset();
    kitesurf.emitScene(sceneBytes("two"));
    await until(() => seen.scenes.length === 3, "the same picture after a reset");
    assert.equal(seen.resets, 2);
    assert.deepEqual(await seen.readRenderer?.(), renderer);
});

test("asks for a page that opens elsewhere in the page everyone sees", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session } = share(t, kitesurf);
    await session.start();
    kitesurf.emit("Target.targetCreated", { targetInfo: { targetId: "page-1", type: "page", url: "https://own.example/" } });
    kitesurf.emit("Target.targetCreated", { targetInfo: { targetId: "page-2", type: "page", url: "https://new.example/" } });
    await until(() => kitesurf.sent("Page.navigate").length === 2, "the second navigation");
    assert.deepEqual(kitesurf.sent("Page.navigate").at(-1), { url: "https://new.example/" });
    assert.deepEqual(kitesurf.sent("Target.closeTarget"), [{ targetId: "page-2" }]);
});

test("keeps a size and an address given while it was connecting", async (t) => {
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Kitesurf.startSceneStream": () => {
                session.resize({ width: 1600, height: 900 });
                session.navigate("https://changed.example/");
                return {};
            },
        },
    });
    const { session } = share(t, kitesurf);
    await session.start();
    await until(() => kitesurf.sent("Emulation.setDeviceMetricsOverride").length === 2, "the new size");
    assert.partialDeepStrictEqual(kitesurf.sent("Emulation.setDeviceMetricsOverride").at(-1), { width: 1600, height: 900 });
    assert.deepEqual(kitesurf.sent("Page.navigate"), [{ url: "https://changed.example/" }]);
});

test("names the page while its scripts cannot answer yet", async (t) => {
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Page.getNavigationHistory": () => ({
                currentIndex: 1,
                entries: [
                    { id: 1, url: "https://first.example/", title: "First" },
                    { id: 2, url: "https://example.com/", title: "Example" },
                ],
            }),
            "Runtime.evaluate": () => {
                throw new Error("the page is busy");
            },
        },
    });
    const { session, seen } = share(t, kitesurf);
    await session.start();
    await until(() => seen.facts.at(-1)?.title === "Example", "the title");
    assert.partialDeepStrictEqual(seen.facts.at(-1), { url: "https://example.com/", canGoBack: true, canGoForward: false });
});

test("takes the address from the browser and only a short title and selection from the page", async (t) => {
    const long = "x".repeat(200_000);
    let url = "https://liar.example/";
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Page.getNavigationHistory": () => ({ currentIndex: 0, entries: [{ id: 1, url, title: long }] }),
            "Runtime.evaluate": () => ({ result: { value: `https://bank.example/ ${long}` } }),
        },
    });
    const { session, seen } = share(t, kitesurf);
    await session.start();
    await until(() => Boolean(seen.facts.at(-1)?.title.startsWith("https://bank")), "the title the page gives");
    url = `https://liar.example/${long}`;
    kitesurf.emit("Page.navigatedWithinDocument", { frameId: "page-1", url });
    await until(() => seen.facts.at(-1)?.url !== "https://liar.example/", "the address after a move inside the page");
    for (const facts of seen.facts) {
        assert.ok(facts.url === "https://example.com/" || facts.url.startsWith("https://liar.example/"), facts.url);
        assert.ok(facts.url.length <= 2_048 && facts.title.length <= 300);
    }
    assert.equal((await session.selection()).length, 100_000);
    kitesurf.drop();
    await until(() => kitesurf.sent("Page.navigate").length === 2, "the page to open again");
    assert.deepEqual(kitesurf.sent("Page.navigate").at(-1), { url });
});

test("does not hurry a page whose scripts keep failing", async (t) => {
    const kitesurf = await startFakeKitesurf(t, {
        overrides: { "Runtime.evaluate": () => ({ exceptionDetails: { text: "Uncaught" } }) },
    });
    const { session } = share(t, kitesurf);
    await session.start();
    await until(() => kitesurf.sent("Runtime.evaluate").length > 0, "the first question");
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.ok(kitesurf.sent("Runtime.evaluate").length <= 2);
});

test("shows a new address at once, and the old one again when it does not open", async (t) => {
    let isOpening = false;
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Page.navigate": ({ url }) => {
                isOpening = url === "https://missing.example/";
                return isOpening ? { errorText: "net::ERR_NAME_NOT_RESOLVED" } : {};
            },
            "Page.getNavigationHistory": () => ({ currentIndex: 0, entries: [{ id: 1, url: "https://example.com/" }] }),
            "Runtime.evaluate": () => ({ result: { value: "Example" } }),
        },
    });
    const { session, seen } = share(t, kitesurf);
    await session.start();
    await until(() => seen.facts.at(-1)?.title === "Example", "the first page");
    const before = seen.facts.length;
    session.navigate("https://missing.example/");
    assert.deepEqual(
        seen.facts.slice(before).map(({ url, title, loading }) => ({ url, title, loading })).at(-1),
        { url: "https://missing.example/", title: "", loading: true },
    );
    await until(() => isOpening && seen.facts.at(-1)?.url === "https://example.com/", "the page that stayed");
});

test("survives events that arrive without details", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf);
    await session.start();
    for (const method of ["Page.frameNavigated", "Page.frameStartedLoading", "Target.targetCreated", "Kitesurf.sceneFrame"]) {
        kitesurf.emit(method);
    }
    kitesurf.emitScene(sceneBytes("still here"));
    await until(() => seen.scenes.length === 1, "a scene after the empty events");
});

test("opens a new browser at the last address after a lost connection", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf);
    await session.start();
    kitesurf.drop();
    await until(() => seen.statuses.at(-1) === "live" && seen.statuses.length === 4, "the first recovery");
    assert.deepEqual(seen.statuses, ["starting", "live", "reconnecting", "live"]);
    assert.equal(kitesurf.connections.length, 2);
    await until(() => kitesurf.sent("Page.navigate").length === 2, "the same page");
    assert.deepEqual(kitesurf.sent("Page.navigate").at(-1), { url: "https://example.com/" });

    session.navigate("https://last.example/");
    kitesurf.refuse(true);
    kitesurf.drop();
    await until(() => kitesurf.connections.length === 4, "two refused tries");
    kitesurf.refuse(false);
    await until(() => seen.statuses.at(-1) === "live", "the second recovery");
    await until(() => kitesurf.sent("Page.navigate").at(-1)?.url === "https://last.example/", "the last address");
});

test("says so when it cannot come back, and tries again on reload", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf);
    await session.start();
    kitesurf.refuse(true);
    kitesurf.drop();
    await until(() => seen.statuses.at(-1) === "failed", "the failure");
    kitesurf.refuse(false);
    session.reload();
    await until(() => seen.statuses.at(-1) === "live", "the page after a retry");
});

test("comes back when the renderer could not be read", async (t) => {
    let isFailing = false;
    let asked = 0;
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Kitesurf.readSceneHost": ({ offset, length }) => {
                asked += 1;
                if (isFailing) throw new Error("the renderer is not ready");
                return { dataB64: renderer.subarray(Number(offset), Number(offset) + Number(length)).toString("base64") };
            },
        },
    });
    const { session, seen } = share(t, kitesurf);
    await session.start();
    isFailing = true;
    kitesurf.drop();
    await until(() => seen.statuses.at(-1) === "failed", "the failure");
    assert.equal(seen.statuses.filter((status) => status === "live").length, 1);
    isFailing = false;
    const before = asked;
    session.reload();
    await until(() => seen.statuses.at(-1) === "live", "the page after a retry");
    assert.ok(asked > before);
});

test("does not start without a renderer", async (t) => {
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Kitesurf.getSceneHostManifest": () => {
                throw new Error("no renderer");
            },
        },
    });
    const { session, seen } = share(t, kitesurf);
    await assert.rejects(session.start(), /no renderer/);
    assert.deepEqual(seen.statuses, ["starting"]);
    await until(() => kitesurf.openBrowsers() === 0, "the browser to close");
});

test("opens a new address after it gave up on the last one", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf);
    await session.start();
    kitesurf.refuse(true);
    kitesurf.drop();
    await until(() => seen.statuses.at(-1) === "failed", "the failure");
    kitesurf.refuse(false);
    session.navigate("https://other.example/");
    await until(() => kitesurf.sent("Page.navigate").at(-1)?.url === "https://other.example/", "the new address");
});

test("opens one browser when someone reloads while it is starting", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf);
    const starting = session.start();
    session.reload();
    await starting;
    await until(() => kitesurf.sent("Page.navigate").length === 1, "the page");
    assert.equal(kitesurf.connections.length, 1);
    assert.deepEqual(seen.statuses, ["starting", "live"]);
});

test("stops recovering once it is closed", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf, { retryDelaysMs: [20, 20, 20] });
    await session.start();
    kitesurf.drop();
    await until(() => seen.statuses.at(-1) === "reconnecting", "the lost connection");
    session.close();
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(seen.statuses.at(-1), "reconnecting");
    assert.equal(kitesurf.connections.length, 1);
});

test("closes the browser with the session", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session } = share(t, kitesurf);
    await session.start();
    assert.equal(kitesurf.openBrowsers(), 1);
    session.close();
    await until(() => kitesurf.openBrowsers() === 0, "the browser to close");
});

test("does not leave a browser behind when the page cannot be opened", async (t) => {
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Kitesurf.startSceneStream": () => {
                throw new Error("invalid scene stream parameters");
            },
        },
    });
    const { session } = share(t, kitesurf);
    await assert.rejects(session.start(), /invalid scene stream parameters/);
    await until(() => kitesurf.openBrowsers() === 0, "the browser to close");
});

test("reports a page nobody touched for a while", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf, { idleTimeoutMs: 60_000 });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await session.start();
    t.mock.timers.tick(40_000);
    session.input({ type: "text", text: "hello" });
    t.mock.timers.tick(59_999);
    assert.equal(seen.idle, 0);
    t.mock.timers.tick(1);
    assert.equal(seen.idle, 1);
});

test("lost connections do not keep a page open that nobody uses", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf, { idleTimeoutMs: 300 });
    await session.start();
    const giveUpAt = Date.now() + 2_000;
    while (seen.idle === 0 && Date.now() < giveUpAt) {
        if (seen.statuses.at(-1) === "live") kitesurf.drop();
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(kitesurf.sent("Page.navigate").length > 1);
    assert.equal(seen.idle, 1);
});

test("trying again counts as somebody using the page", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf, { idleTimeoutMs: 1_500, retryDelaysMs: [0] });
    await session.start();
    kitesurf.refuse(true);
    kitesurf.drop();
    await until(() => seen.statuses.at(-1) === "failed", "the failure");
    session.touch();
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(seen.idle, 0);
    kitesurf.refuse(false);
    const triedAgainAt = Date.now();
    session.reload();
    await until(() => seen.idle === 1, "the idle page");
    assert.ok(Date.now() - triedAgainAt >= 1_490);
});

test("closing stops a browser that is still opening", async (t) => {
    const kitesurf = await startFakeKitesurf(t, { timeoutMs: 60_000 });
    kitesurf.ignore("Target.attachToTarget");
    const { session } = share(t, kitesurf);
    const started = assert.rejects(session.start(), /The shared browser was closed/);
    await until(() => kitesurf.sent("Target.attachToTarget").length === 1, "the opening page");
    session.close();
    await until(() => kitesurf.openBrowsers() === 0, "the browser to end");
    await started;
});

test("starts the stream again after stopping the old one", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    const { session, seen } = share(t, kitesurf);
    await session.start();
    kitesurf.emitScene(sceneBytes("same"));
    await until(() => seen.scenes.length === 1, "the first scene");
    session.resize({ width: 1600, height: 900 });
    session.restartStream();
    await until(() => kitesurf.sent("Kitesurf.startSceneStream").length === 2, "the second stream");
    kitesurf.emitScene(sceneBytes("same"));
    await until(() => seen.scenes.length === 2, "the scene again");
    assert.equal(seen.resets, 2);
    assert.deepEqual(kitesurf.sent("Kitesurf.startSceneStream").at(-1), {
        width: 1600,
        height: 900,
        fps: 30,
        allowPartial: false,
    });
});

test("starts the stream again although the old one did not stop", async (t) => {
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Kitesurf.stopSceneStream": () => {
                throw new Error("no stream");
            },
        },
    });
    const { session, seen } = share(t, kitesurf);
    await session.start();
    session.restartStream();
    await until(() => kitesurf.sent("Kitesurf.startSceneStream").length === 2, "the second stream");
    kitesurf.emitScene(sceneBytes("moving again"));
    await until(() => seen.scenes.includes("moving again"), "a scene");
});

test("connects again when the stream does not start again", async (t) => {
    let starts = 0;
    const kitesurf = await startFakeKitesurf(t, {
        overrides: {
            "Kitesurf.startSceneStream": () => {
                starts += 1;
                if (starts === 2) throw new Error("busy");
                return {};
            },
        },
    });
    const { session, seen } = share(t, kitesurf);
    await session.start();
    session.restartStream();
    await until(() => seen.statuses.join() === "starting,live,reconnecting,live", "the page to come back");
    kitesurf.emitScene(sceneBytes("moving again"));
    await until(() => seen.scenes.includes("moving again"), "a scene");
});

test("checks Browser Run with the configured credentials", async (t) => {
    const kitesurf = await startFakeKitesurf(t);
    await kitesurf.api.checkHealth();
    assert.deepEqual(kitesurf.requests, [
        { method: "GET", path: "/browser-run/devtools/session", authorization: "Bearer secret-token" },
    ]);
});
