import assert from "node:assert/strict";
import test from "node:test";
import { erasedTo, moveCaret, type CaretKey } from "../src/caret.js";

const read = (marked: string) => {
    const focus = marked.replace("[", "").indexOf("|");
    const anchor = marked.replace("|", "").indexOf("[");
    return { value: marked.replace("[", "").replace("|", ""), caret: { anchor: anchor === -1 ? focus : anchor, focus } };
};

const press = (marked: string, key: string, options: Partial<CaretKey> = {}) => {
    const { value, caret } = read(marked);
    const next = moveCaret(value, caret, { key, byWord: false, isExtending: false, isMultiline: true, ...options });
    if (!next) return null;
    const shown = [...value.split(""), ""];
    if (next.anchor !== next.focus) shown[next.anchor] = `[${shown[next.anchor]}`;
    shown[next.focus] = `|${shown[next.focus]}`;
    return shown.join("");
};

for (const [name, from, key, options, to] of [
    ["one character back", "hello|", "ArrowLeft", {}, "hell|o"],
    ["one character on", "he|llo", "ArrowRight", {}, "hel|lo"],
    ["nowhere before the start", "|hello", "ArrowLeft", {}, "|hello"],
    ["nowhere past the end", "hello|", "ArrowRight", {}, "hello|"],
    ["over a whole emoji", "hi 👨‍👩‍👧|", "ArrowLeft", {}, "hi |👨‍👩‍👧"],
    ["to the front of a selection", "a[bc|d", "ArrowLeft", {}, "a|bcd"],
    ["to the back of a selection", "a[bc|d", "ArrowRight", {}, "abc|d"],
    ["a word back", "one two, |three", "ArrowLeft", { byWord: true }, "one |two, three"],
    ["a word on", "one| two three", "ArrowRight", { byWord: true }, "one two| three"],
    ["over a word that is not English", "año está|", "ArrowLeft", { byWord: true }, "año |está"],
    ["over a word of letters outside the basic plane", "a 𝒳𝒴|", "ArrowLeft", { byWord: true }, "a |𝒳𝒴"],
    ["over punctuation to the start of everything", "👍 ...|", "ArrowLeft", { byWord: true }, "|👍 ..."],
    ["to the start of the line", "one\ntw|o", "Home", {}, "one\n|two"],
    ["to the end of the line", "o|ne\ntwo", "End", {}, "one|\ntwo"],
    ["to the start of everything", "one\ntw|o", "Home", { byWord: true }, "|one\ntwo"],
    ["to the end of everything", "o|ne\ntwo", "End", { byWord: true }, "one\ntwo|"],
    ["to the line above, no further than its end", "a\nlong|", "ArrowUp", {}, "a|\nlong"],
    ["to the line below", "on|e\ntwo", "ArrowDown", {}, "one\ntw|o"],
    ["over an empty line", "\n|x", "ArrowUp", {}, "|\nx"],
    ["selecting as it goes", "hello|", "ArrowLeft", { isExtending: true }, "hell|o["],
] as const) {
    test(`the cursor moves ${name}`, () => assert.equal(press(from, key, options), to));
}

test("up and down belong to the page in a box with one line", () => {
    assert.equal(press("he|llo", "ArrowUp", { isMultiline: false }), null);
});

test("erases to the start of a word or a line", () => {
    assert.equal(erasedTo("one two", 7, "Backspace", false), 4);
    assert.equal(erasedTo("one\ntwo three", 13, "Backspace", true), 4);
    assert.equal(erasedTo("one two", 0, "Delete", false), 3);
    assert.equal(erasedTo("one two\nthree", 0, "Delete", true), 7);
});

test("a very long word costs no more than its length", () => {
    const long = "a".repeat(40_000);
    const started = performance.now();
    assert.equal(erasedTo(`${long} b`, 40_002, "Backspace", false), 40_001);
    assert.equal(erasedTo(`${long} `, 40_001, "Backspace", false), 0);
    assert.equal(erasedTo(`b ${long}`, 1, "Delete", false), 40_002);
    assert.equal(erasedTo(" ".repeat(40_000), 40_000, "Backspace", false), 0);
    assert.ok(performance.now() - started < 500);
});
