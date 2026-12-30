import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import { KitesurfPage } from "../src/kitesurf/kitesurfPage.js";
import { chromePath, skipWithoutChrome } from "./support/chrome.js";
import { listenHttp } from "./support/docker.js";
import { startFakeKitesurf } from "./support/fakeKitesurf.js";

test("a browser that moves the cursor itself is not made to move it twice", { skip: skipWithoutChrome }, async (t) => {
    const site = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(`<!doctype html><title>Form</title><input value="one two three" autofocus>`);
    });
    const url = `http://127.0.0.1:${await listenHttp(site)}/`;
    t.after(() => {
        site.closeAllConnections();
        site.close();
    });
    const chrome = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--mute-audio"] });
    t.after(() => chrome.close());
    const kitesurf = await startFakeKitesurf(t, { chromeEndpoint: chrome.wsEndpoint() });
    const shared = await KitesurfPage.open({
        socketUrl: kitesurf.socketUrl,
        headers: {},
        timeoutMs: 5_000,
        size: { width: 1280, height: 720 },
        events: {
            onReset: () => undefined,
            onResources: () => undefined,
            onScene: () => undefined,
            onFacts: () => undefined,
            onLost: () => undefined,
        },
    });
    t.after(() => shared.close());
    await shared.openDocument(url, 5_000);
    const [page] = await chrome.pages();
    await page.$eval("input", (field) => {
        field.focus();
        field.setSelectionRange(13, 13);
    });
    const state = () => page.$eval("input", (field) => `${field.value}|${field.selectionStart}`);
    const becomes = async (expected: string) => {
        for (let turn = 0; turn < 100 && (await state()) !== expected; turn += 1) await delay(20);
        await delay(50);
        assert.equal(await state(), expected);
    };
    const press = (key: string, keyCode: number) => {
        for (const action of ["down", "up"] as const) {
            shared.input({ type: "key", action, key, code: key, keyCode, text: "", modifiers: 0 });
        }
    };
    press("ArrowLeft", 37);
    await becomes("one two three|12");
    press("Home", 36);
    await becomes("one two three|0");
});
