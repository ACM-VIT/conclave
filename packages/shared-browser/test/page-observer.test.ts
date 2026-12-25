import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import puppeteer from "puppeteer-core";
import { KitesurfManager } from "../src/KitesurfManager.js";
import { chromePath, skipWithoutChrome } from "./support/chrome.js";
import { listenHttp } from "./support/docker.js";

const openInRoom = async (t: TestContext, body: string) => {
    const site = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(`<!doctype html><title>Library</title>${body}`);
    });
    const url = `http://127.0.0.1:${await listenHttp(site)}/`;
    const chrome = await puppeteer.launch({
        executablePath: chromePath,
        headless: true,
        args: ["--no-sandbox", "--mute-audio"],
    });
    const manager = new KitesurfManager(
        {
            cloudflareAccountId: "account-1",
            cloudflareApiToken: "secret-token",
            cloudflareBrowserRunBaseUrl: "https://api.cloudflare.test/browser-run",
        },
        async (_input, init) =>
            Response.json(
                init?.method === "PUT"
                    ? { id: "target-1", devtoolsFrontendUrl: "https://live.browser.run/ui/view?wss=session-1" }
                    : { sessionId: "session-1", webSocketDebuggerUrl: chrome.wsEndpoint() },
            ),
        () => puppeteer.connect({ browserWSEndpoint: chrome.wsEndpoint() }),
    );
    t.after(async () => {
        await manager.shutdown();
        await chrome.close();
        site.closeAllConnections();
        site.close();
    });
    const page = await chrome.newPage();
    await page.goto(url);
    const launched = await manager.launchBrowser({ roomId: "room", url });
    assert.ok(launched.success, launched.error);
    return { url, page, observe: () => manager.observeForAgent("room") };
};

test("the agent sees the text and the visible controls of a real page", { skip: skipWithoutChrome }, async (t) => {
    const { url, page, observe } = await openInRoom(
        t,
        `<h1>Find   a
            book</h1>
        <search><form><input type="search" name="q" placeholder="Search books"></form></search>
        <form method="post"><button aria-label="Sign in now">Sign in</button></form>
        <a href="/hours">Opening hours</a>
        <a href="/secret" style="display:none">Hidden</a>`,
    );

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
