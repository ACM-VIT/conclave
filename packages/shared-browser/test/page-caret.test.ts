import assert from "node:assert/strict";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer, { type Page } from "puppeteer-core";
import { inVisualOrder, levelsOf } from "../src/bidi.js";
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

const drawnLetters = (page: Page, text: string, direction: string, width: string) =>
    page.evaluate(
        (value, dir, boxWidth) => {
            const box = document.createElement("div");
            box.dir = dir;
            box.style.cssText = `position: absolute; top: 0; left: 0; width: ${boxWidth}; font: 16px/20px sans-serif; white-space: pre-wrap`;
            box.textContent = value;
            document.body.append(box);
            const range = document.createRange();
            const letters = [...value].map((_letter, at) => {
                range.setStart(box.firstChild as Text, at);
                range.setEnd(box.firstChild as Text, at + 1);
                const { left, right, top } = range.getClientRects()[0];
                return { at, left, right, row: Math.floor(top / 20) };
            });
            box.remove();
            return letters;
        },
        text,
        direction,
        width,
    );

const MIXED_LINES = [
    "abc אבג def",
    "שלום hello עולם",
    "Note: שלום עולם, at 12:30 today",
    "הערה: hello world 1,250.50 כאן",
    "مرحبا hello ١٢٣ عالم 45%",
    "السعر 12-15 USD فقط",
    "המחיר 45% (או 30$) היום",
    "one, אב-גד; two/שלום... three!",
    "a1ב2c3ד",
    "+972-50-123 שלום",
    "...אבג abc...",
];

test("letters are taken to run in the order Chrome draws them", { skip: skipWithoutChrome }, async (t) => {
    const page = await (await launchChrome(t)).newPage();
    for (const line of MIXED_LINES) {
        for (const direction of ["ltr", "rtl"]) {
            const drawn = (await drawnLetters(page, line, direction, "max-content")).sort((one, other) => one.left - other.left);
            const levels = levelsOf(line, direction === "rtl");
            const order = inVisualOrder([...line].map((_letter, at) => ({ at, level: levels[at] })));
            assert.deepEqual(order.map(({ at }) => at), drawn.map(({ at }) => at), `${line} in ${direction}`);
        }
    }
});

test("Left and Right follow what is drawn, across rows that run both ways", { skip: skipWithoutChrome }, async (t) => {
    const { page, press } = await openShared(
        t,
        `<textarea style="width: 150px; height: 200px; font: 16px/20px sans-serif; padding: 0; border: 0; overflow: hidden"></textarea>`,
    );
    await page.$eval("textarea", (field) => (field.onkeyup = () => (field.dataset.isPressed = "yes")));
    const value = "one two שלום עולם טוב מאוד three four 12 חמש five שש six";
    for (const direction of ["ltr", "rtl"]) {
        const isRightToLeft = direction === "rtl";
        const levels = levelsOf(value, isRightToLeft);
        const letters = await drawnLetters(page, value, direction, "150px");
        const place = (at: number) => {
            const { row, left, right } = letters[Math.min(at, value.length - 1)];
            const isRightEdge = (levels[at] === "1") !== (at === value.length);
            return { row, x: isRightEdge ? right : left };
        };
        await page.$eval("textarea", (field, dir, text) => ((field.dir = dir), (field.value = text)), direction, value);
        for (const [key, keyCode, way] of [["ArrowLeft", 37, -1], ["ArrowRight", 39, 1]] as const) {
            const isOn = way === (isRightToLeft ? -1 : 1);
            let at = isOn ? 0 : value.length;
            await putCursor(page, at);
            const rows = new Set([place(at).row]);
            for (let presses = 0; presses <= value.length; presses += 1) {
                press(key, keyCode);
                await page.waitForFunction(() => document.querySelector("textarea")?.dataset.isPressed, { polling: 5 });
                const next = await page.$eval("textarea", (field) => {
                    delete field.dataset.isPressed;
                    return field.selectionStart;
                });
                if (next === at) break;
                const [from, to] = [place(at), place(next)];
                const isRightWay = from.row === to.row ? (to.x - from.x) * way > -0.5 : to.row - from.row === (isOn ? 1 : -1);
                assert.ok(isRightWay, `${key} in ${direction} from ${at} to ${next}`);
                rows.add(to.row);
                at = next;
            }
            assert.equal(rows.size, place(value.length).row + 1);
            assert.ok(rows.size > 2);
        }
    }
});

test("Left and Right follow what is drawn in rich text", { skip: skipWithoutChrome }, async (t) => {
    const { page, press } = await openShared(t, `<p contenteditable></p>`);
    const cursor = () => page.evaluate(() => String(getSelection()?.focusOffset));
    for (const [text, direction, from, key, keyCode, modifiers, to] of [
        ["שלום עולם", "rtl", 2, "ArrowLeft", 37, 0, 3],
        ["שלום עולם", "rtl", 2, "ArrowRight", 39, 0, 1],
        ["שלום עולם", "rtl", 0, "ArrowLeft", 37, CTRL, 4],
        ["שלום עולם", "ltr", 2, "ArrowLeft", 37, 0, 3],
        ["abc אבג def", "ltr", 3, "ArrowRight", 39, 0, 6],
        ["abc אבג def", "ltr", 5, "ArrowRight", 39, 0, 4],
        ["abc אבג def", "ltr", 4, "ArrowRight", 39, 0, 8],
        ["one two", "ltr", 2, "ArrowRight", 39, 0, 3],
        ["one two", "ltr", 7, "ArrowLeft", 37, CTRL, 4],
    ] as const) {
        await page.$eval(
            "p",
            (editor, value, dir, at) => {
                editor.textContent = value;
                editor.dir = dir;
                editor.focus();
                getSelection()?.collapse(editor.firstChild, at);
            },
            text,
            direction,
            from,
        );
        press(key, keyCode, modifiers);
        await becomes(cursor, String(to));
    }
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
