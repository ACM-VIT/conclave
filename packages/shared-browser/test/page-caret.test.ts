import assert from "node:assert/strict";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer, { type Page } from "puppeteer-core";
import { KitesurfPage } from "../src/kitesurf/kitesurfPage.js";
import { chromePath, skipWithoutChrome } from "./support/chrome.js";
import { listenHttp } from "./support/docker.js";
import { startFakeKitesurf } from "./support/fakeKitesurf.js";

const CTRL = 2;

const launchChrome = async (t: TestContext) => {
    const chrome = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--mute-audio"] });
    t.after(() => chrome.close());
    return chrome;
};

const openShared = async (t: TestContext, body: string) => {
    const site = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(`<!doctype html><meta charset="utf-8"><title>Form</title>${body}`);
    });
    const url = `http://127.0.0.1:${await listenHttp(site)}/`;
    t.after(() => {
        site.closeAllConnections();
        site.close();
    });
    const chrome = await launchChrome(t);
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
    const press = (key: string, keyCode: number, modifiers = 0) => {
        for (const action of ["down", "up"] as const) {
            shared.input({ type: "key", action, key, code: key, keyCode, text: "", modifiers });
        }
    };
    return { page, press };
};

const settled = async <T>(state: () => Promise<T>, isExpected: (now: T) => boolean): Promise<T> => {
    for (let turn = 0; turn < 100 && !isExpected(await state()); turn += 1) await delay(20);
    await delay(50);
    return state();
};

const becomes = async (state: () => Promise<string>, expected: string) =>
    assert.equal(await settled(state, (now) => now === expected), expected);

const putCursor = (page: Page, at: number) =>
    page.$eval(
        "input, textarea",
        (field, offset) => {
            field.focus();
            field.setSelectionRange(offset, offset);
        },
        at,
    );

const fieldState = (page: Page) => () =>
    page.$eval("input, textarea", (field) => `${field.value}|${field.selectionStart}-${field.selectionEnd}`);

test("a browser that moves the cursor itself is not made to move it twice", { skip: skipWithoutChrome }, async (t) => {
    const { page, press } = await openShared(t, `<input value="one two three">`);
    await putCursor(page, 13);
    press("ArrowLeft", 37);
    await becomes(fieldState(page), "one two three|12-12");
    press("Home", 36);
    await becomes(fieldState(page), "one two three|0-0");
});

test("a page that handles a word delete keeps the cursor it chose", { skip: skipWithoutChrome }, async (t) => {
    const { page, press } = await openShared(t, `<p contenteditable>one two three four</p><input value="one two three">`);
    const richState = () =>
        page.$eval("p", (editor) => {
            const { anchorOffset, focusOffset } = getSelection() as Selection;
            return `${editor.textContent}|${anchorOffset}-${focusOffset}`;
        });
    const pressInRichText = async (handler: string) => {
        await page.evaluate((body) => {
            const editor = document.querySelector("p") as HTMLElement;
            editor.textContent = "one two three four";
            editor.focus();
            getSelection()?.collapse(editor.firstChild, 7);
            editor.onkeydown = new Function("event", `event.preventDefault(); ${body}`) as () => void;
        }, handler);
        press("Backspace", 8, CTRL);
    };
    await pressInRichText("this.firstChild.deleteData(4, 3)");
    await becomes(richState, "one  three four|4-4");
    await pressInRichText("");
    await becomes(richState, "one two three four|7-7");

    await putCursor(page, 7);
    await page.$eval("input", (field) => {
        field.onkeydown = (event) => {
            event.preventDefault();
            field.setSelectionRange(2, 2);
        };
    });
    press("Backspace", 8, CTRL);
    await becomes(fieldState(page), "one two three|2-2");
    await page.$eval("input", (field) => {
        field.setSelectionRange(7, 7);
        field.onkeydown = (event) => event.preventDefault();
    });
    press("Backspace", 8, CTRL);
    await becomes(fieldState(page), "one two three|7-7");
});
