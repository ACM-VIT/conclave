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
const SHIFT = 8;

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
    return { url, page, press };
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

const selectionOf = (page: Page) => () =>
    page.$eval("textarea", (field) => [field.selectionStart, field.selectionEnd]);

test("the cursor moves over wrapped rows as Chrome moves it, give or take a character", { skip: skipWithoutChrome }, async (t) => {
    const text = "one two three four five six seven eight nine ten eleven twelve\nshort\n\na last line that wraps around the box 漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字 averyveryveryverylongwordthatdoesnotfit";
    const { url, page, press } = await openShared(
        t,
        `<style>div, span { display: none !important; letter-spacing: 9px }</style>
        <textarea style="width: 200px; height: 300px; font: 16px sans-serif">${text}</textarea>`,
    );
    const untouched = await (await launchChrome(t)).newPage();
    await untouched.goto(url);
    const compare = async (from: number, keys: readonly (readonly [string, number, number?])[]) => {
        await putCursor(untouched, from);
        await putCursor(page, from);
        for (const [key, keyCode, modifiers = 0] of keys) {
            if (modifiers === SHIFT) await untouched.keyboard.down("Shift");
            await untouched.keyboard.press(key as "Home");
            if (modifiers === SHIFT) await untouched.keyboard.up("Shift");
            press(key, keyCode, modifiers);
            const expected = await selectionOf(untouched)();
            const isNear = (now: number[]) => now.every((at, index) => Math.abs(at - expected[index]) <= 1);
            const now = await settled(selectionOf(page), isNear);
            assert.ok(isNear(now), `${key} from ${from}: ${now} and not ${expected}`);
        }
    };
    const down = ["ArrowDown", 40] as const;
    const up = ["ArrowUp", 38] as const;
    await compare(10, [down, down, down, down, down, down, down, down]);
    await compare(text.length - 3, [up, up, up, up, up, up, up, up]);
    await compare(40, [["Home", 36], down, ["End", 35]]);
    await page.$eval("textarea", (field) => (field.value = "one two three\nab\none two three"));
    await putCursor(page, 10);
    press(...down);
    await becomes(fieldState(page), "one two three\nab\none two three|16-16");
    const end = await page.$eval("textarea", (field) => {
        const { left, top } = field.getBoundingClientRect();
        return { x: left + 100, y: top + 32 };
    });
    await page.mouse.click(end.x, end.y);
    await becomes(fieldState(page), "one two three\nab\none two three|16-16");
    press(...down);
    const landed = await settled(selectionOf(page), ([at]) => at > 16);
    assert.ok(landed[0] < 21, `a click starts a new column: ${landed}`);
    await page.$eval("textarea", (field, value) => (field.value = value), text);
    await compare(10, [["ArrowDown", 40, SHIFT], ["ArrowDown", 40, SHIFT], ["ArrowUp", 38, SHIFT]]);
    assert.equal(await page.$eval("html", (html) => html.children.length), 2);
});

const UP_AND_DOWN = [
    ["Hebrew in a Hebrew field", "rtl", 7, "שלום עולם טוב מאוד", "שלום עולם טוב מאוד"],
    ["English in a Hebrew field", "rtl", 7, "one two three four", "one two three four"],
    ["Hebrew in an English field", "ltr", 7, "שלום עולם טוב מאוד", "שלום עולם טוב מאוד"],
    ["English above Hebrew", "rtl", 7, "one two three four", "שלום עולם טוב מאוד"],
    ["Arabic digits", "rtl", 7, "١٢٣٤٥٦٧٨٩٠١٢٣٤", "١٢٣٤٥٦٧٨٩٠١٢٣٤"],
    ["Arabic digits in an English field", "ltr", 7, "١٢٣٤٥٦٧٨٩٠١٢٣٤", "١٢٣٤٥٦٧٨٩٠١٢٣٤"],
    ["digits in a Hebrew field", "rtl", 7, "1234567890 1234", "1234567890 1234"],
    ["Hebrew with English and numbers", "rtl", 7, "שלום one 12 עולם", "שלום one 12 עולם"],
    ["an English sentence in a Hebrew field", "rtl", 7, "one two three.", "one two three."],
    ["Hebrew inside English", "ltr", 16, "Note: שלום עולם טוב מאוד here", "Note: שלום עולם טוב מאוד here"],
    ["English inside Hebrew", "rtl", 14, "הערה: hello world today כאן", "הערה: hello world today כאן"],
    ["the end of English that ends in Hebrew", "ltr", 15, "hello שלום עולם", "hello world today"],
    ["the end of Hebrew that ends in English", "rtl", 16, "שלום hello world", "שלום עולם טוב מאוד"],
    ["a field that follows each line, Hebrew first", "auto", 7, "שלום עולם טוב מאוד", "one two three four"],
    ["a field that follows each line, English first", "auto", 7, "one two three four", "שלום עולם טוב מאוד"],
    ["a line that ends in a space", "ltr", 18, "one two three four ", "one two three four"],
] as const;

test("Up and Down keep the column whichever way the text runs", { skip: skipWithoutChrome }, async (t) => {
    const { url, page, press } = await openShared(t, `<textarea style="width: 400px; height: 100px; font: 16px sans-serif"></textarea>`);
    const untouched = await (await launchChrome(t)).newPage();
    await untouched.goto(url);
    const wrong: string[] = [];
    for (const [name, direction, from, first, second] of UP_AND_DOWN) {
        const value = `${first}\n${second}`;
        for (const each of [page, untouched]) {
            await each.$eval("textarea", (field, way, text) => ((field.dir = way), (field.value = text)), direction, value);
            await putCursor(each, from);
        }
        for (const [key, keyCode] of [["ArrowDown", 40], ["ArrowUp", 38]] as const) {
            await untouched.keyboard.press(key);
            press(key, keyCode);
            const [expected] = await selectionOf(untouched)();
            const isNear = ([at]: number[]) => Math.abs(at - expected) <= 1;
            const now = await settled(selectionOf(page), isNear);
            if (!isNear(now)) wrong.push(`${name}, ${key}: ${now} and not ${expected}`);
        }
    }
    assert.deepEqual(wrong, []);
});

test("a space that hangs past the edge does not make a row of its own", { skip: skipWithoutChrome }, async (t) => {
    const { url, page, press } = await openShared(
        t,
        `<textarea style="width: 100px; height: 200px; font: 16px monospace; padding: 0; border: 0">abcdefghij \n1234567890</textarea>`,
    );
    const untouched = await (await launchChrome(t)).newPage();
    await untouched.goto(url);
    for (const [from, key, keyCode] of [[11, "Home", 36], [5, "ArrowDown", 40], [5, "End", 35], [17, "ArrowUp", 38]] as const) {
        await putCursor(untouched, from);
        await putCursor(page, from);
        await untouched.keyboard.press(key);
        press(key, keyCode);
        const [expected] = await selectionOf(untouched)();
        const now = await settled(selectionOf(page), ([at]) => at === expected);
        assert.equal(now[0], expected, `${key} from ${from}`);
    }
    await putCursor(page, 11);
    press("Backspace", 8, CTRL | SHIFT);
    await becomes(fieldState(page), "abcdefghij \n1234567890|0-11");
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
