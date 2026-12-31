import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { observeForAgent } from "../src/kitesurf/agent.js";
import { KitesurfPage, type PageFacts } from "../src/kitesurf/kitesurfPage.js";
import { chromePath, skipWithoutChrome } from "./support/chrome.js";
import { listenHttp } from "./support/docker.js";
import { startFakeKitesurf, until } from "./support/fakeKitesurf.js";

const startChrome = async (t: TestContext, body: string) => {
    const site = createServer((req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(`<!doctype html><title>${req.url === "/" ? "Library" : req.url}</title>${body}`);
    });
    const url = `http://127.0.0.1:${await listenHttp(site)}/`;
    t.after(() => {
        site.closeAllConnections();
        site.close();
    });
    const chrome = await puppeteer.launch({
        executablePath: chromePath,
        headless: true,
        args: ["--no-sandbox", "--mute-audio"],
    });
    t.after(() => chrome.close());
    const [page] = await chrome.pages();
    return { url, chrome, page };
};

const openShared = async (t: TestContext, chromeEndpoint: string) => {
    const kitesurf = await startFakeKitesurf(t, { chromeEndpoint });
    const facts: PageFacts[] = [];
    const shared = await KitesurfPage.open({
        socketUrl: kitesurf.api.kitesurfUrl,
        headers: {},
        timeoutMs: 5_000,
        size: { width: 1280, height: 720 },
        events: {
            onReset: () => undefined,
            onResources: () => undefined,
            onScene: () => undefined,
            onFacts: (news) => facts.push(news),
            onLost: () => undefined,
        },
    });
    t.after(() => shared.close());
    return { shared, facts };
};

test("the agent sees the text and the visible controls of a real page", { skip: skipWithoutChrome }, async (t) => {
    const { url, chrome, page } = await startChrome(
        t,
        `<h1>Find   a
            book</h1>
        <search><form><input type="search" name="q" placeholder="Search books"></form></search>
        <form method="post"><button aria-label="Sign in now">Sign in</button></form>
        <a href="/hours">Opening hours</a>
        <a href="/secret" style="display:none">Hidden</a>`,
    );
    const { shared } = await openShared(t, chrome.wsEndpoint());
    await shared.openDocument(url, 5_000);
    const observe = () => observeForAgent(shared);

    const first = await observe();

    assert.equal(first.url, url);
    assert.equal(first.title, "Library");
    assert.match(first.text, /^Find a book /);
    assert.deepEqual(first.elements, [
        { id: "e1", tag: "input", label: "Search books", inputType: "search", formMethod: "get", isSearchForm: true },
        { id: "e2", tag: "button", text: "Sign in", label: "Sign in now", inputType: "submit", formMethod: "post", isSearchForm: false },
        { id: "e3", tag: "a", text: "Opening hours", href: `${url}hours`, isSearchForm: false },
    ]);

    await page.evaluate(`document.body.prepend(Object.assign(document.createElement("button"), { textContent: "New" }))`);
    const second = await observe();

    assert.deepEqual(
        second.elements.map(({ id, text }) => [id, text]),
        [["e4", "New"], ["e1", undefined], ["e2", "Sign in"], ["e3", "Opening hours"]],
    );
    assert.equal(await page.$eval('[data-conclave-agent-id="e3"]', (element) => element.textContent), "Opening hours");
});

test("the observer still tracks controls when the server bundle renames helpers", { skip: skipWithoutChrome }, async (t) => {
    const dir = await mkdtemp(join(import.meta.dirname, ".observer-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const outfile = join(dir, "agent.mjs");
    await build({
        entryPoints: [join(import.meta.dirname, "../src/kitesurf/agent.ts")],
        outfile,
        platform: "node",
        format: "esm",
        bundle: true,
        keepNames: true,
        minifyIdentifiers: true,
    });
    const bundled = await import(outfile);
    const { url, chrome, page } = await startChrome(t, `<button>First</button><button>Second</button>`);
    const { shared } = await openShared(t, chrome.wsEndpoint());
    await shared.openDocument(url, 5_000);
    const observe = () => bundled.observeForAgent(shared);
    await observe();
    await page.evaluate(() => document.querySelector("button")?.remove());
    assert.equal((await observe()).elements[0].id, "e2");

    await page.reload();
    assert.deepEqual((await observe()).elements.map(({ id }) => id), ["e1", "e2"]);
});

test("back and forward follow the pages people opened, and the title stays current", { skip: skipWithoutChrome }, async (t) => {
    const { url, chrome, page } = await startChrome(t, `<a id="next" href="/next">Next</a>`);
    const { shared, facts } = await openShared(t, chrome.wsEndpoint());
    const latest = () => facts.at(-1);

    await shared.navigate(url);
    await until(() => latest()?.title === "Library" && !latest()?.loading, "the first page");
    assert.deepEqual(latest(), { url, title: "Library", loading: false, canGoBack: false, canGoForward: false });

    await page.click("#next");
    await until(() => latest()?.title === "/next" && latest()?.canGoBack === true, "the second page");
    await shared.goThroughHistory(-1);
    await until(() => latest()?.url === url && latest()?.canGoForward === true, "the first page again");
    assert.equal(latest()?.canGoBack, false);

    await shared.goThroughHistory(-1);
    await shared.goThroughHistory(1);
    await until(() => latest()?.url === `${url}next` && latest()?.title === "/next" && !latest()?.loading, "the second page again");

    await page.evaluate(`history.pushState({}, "", "/written"); document.title = "Written"`);
    await until(() => latest()?.title === "Written", "a title the page wrote itself");
    assert.equal(latest()?.url, `${url}written`);
});

test("copies the selected words but never a password", { skip: skipWithoutChrome }, async (t) => {
    const { url, chrome, page } = await startChrome(t, `<p>Some words</p><input id="name" value="Ada Lovelace"><input id="secret" type="password" value="hunter2">`);
    const { shared } = await openShared(t, chrome.wsEndpoint());
    await shared.openDocument(url, 5_000);
    await page.evaluate(`getSelection().selectAllChildren(document.querySelector("p"))`);
    assert.equal(await shared.selection(), "Some words");
    await page.evaluate(`document.querySelector("#name").focus(); document.querySelector("#name").setSelectionRange(0, 3)`);
    assert.equal(await shared.selection(), "Ada");
    await page.evaluate(`document.querySelector("#secret").focus(); document.querySelector("#secret").select()`);
    assert.equal(await shared.selection(), "");
});
