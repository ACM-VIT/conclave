import assert from "node:assert/strict";
import test from "node:test";
import { erasedTo, moveCaret, type CaretKey, type Measure } from "../src/caret.js";

const read = (marked: string) => {
    const focus = marked.replace("[", "").indexOf("|");
    const anchor = marked.replace("|", "").indexOf("[");
    return { value: marked.replace("[", "").replace("|", ""), caret: { anchor: anchor === -1 ? focus : anchor, focus } };
};

const inBoxOf =
    (columns: number): Measure =>
    (line, offsets) => {
        const places: { row: number; x: number }[] = [];
        let row = 0;
        let x = 0;
        for (const { 0: word, index } of line.matchAll(/\S+\s*|\s+/g)) {
            const width = [...word.trimEnd()].reduce((sum, letter) => sum + (letter === "i" ? 0.5 : 1), 0);
            if (x > 0 && x + width > columns) [row, x] = [row + 1, 0];
            for (let at = 0; at < word.length; at += 1) {
                places[index + at] = { row, x };
                x += word[at] === "i" ? 0.5 : 1;
            }
        }
        places[line.length] = { row, x };
        return offsets.map((offset) => places[offset]);
    };

const press = (marked: string, key: string, options: Partial<CaretKey> = {}, measure?: Measure) => {
    const { value, caret } = read(marked);
    const pressed = { key, byWord: false, isExtending: false, isMultiline: true, ...options };
    const next = moveCaret(value, caret, pressed, measure);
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

for (const [name, from, key, options, to] of [
    ["down to the next row of the same paragraph", "one t|wo three four", "ArrowDown", {}, "one two three| four"],
    ["up to the row before", "one two thr|ee four", "ArrowUp", {}, "one| two three four"],
    ["by place and not by letter count", "iiii| two three", "ArrowDown", {}, "iiii two th|ree"],
    ["down out of a paragraph into the next", "one two th|ree\nfour", "ArrowDown", {}, "one two three\nfo|ur"],
    ["up into the last row of the paragraph above", "one two three\nfo|ur", "ArrowUp", {}, "one two th|ree\nfour"],
    ["to the start of the row", "one two thr|ee four", "Home", {}, "one two |three four"],
    ["to the end of the row, before the space it wraps at", "o|ne two three", "End", {}, "one two| three"],
    ["nowhere when it is at the end of the row", "one two| three", "End", {}, "one two| three"],
    ["selecting to the row below", "one| two three four", "ArrowDown", { isExtending: true }, "one[ two thr|ee four"],
    ["down from the back of a selection", "one [two three| four", "ArrowDown", {}, "one two three four|"],
    ["up from the front of a selection", "one two [three four|", "ArrowUp", {}, "|one two three four"],
] as const) {
    test(`in a box that wraps, the cursor moves ${name}`, () => assert.equal(press(from, key, options, inBoxOf(8)), to));
}

test("up and down keep to one place across a shorter row", () => {
    const value = "one two\na\none two";
    const down = { key: "ArrowDown", byWord: false, isExtending: false, isMultiline: true };
    const short = moveCaret(value, { anchor: 6, focus: 6 }, down);
    assert.equal(short?.focus, 9);
    assert.equal(short && moveCaret(value, short, down)?.focus, 16);
});

test("a row in a long paragraph is found with few marks", () => {
    const paragraph = "one two three ".repeat(3_000);
    let layouts = 0;
    const measure: Measure = (line, offsets) => {
        layouts += 1;
        assert.ok(offsets.length <= 202);
        return inBoxOf(8)(line, offsets);
    };
    const at = 14 * 1_500;
    const next = moveCaret(
        paragraph,
        { anchor: at, focus: at },
        { key: "ArrowDown", byWord: false, isExtending: false, isMultiline: true },
        measure,
    );
    assert.equal(next?.focus, at + 8);
    assert.ok(layouts <= 6, `${layouts} layouts`);
});

test("up and down belong to the page in a box with one line", () => {
    assert.equal(press("he|llo", "ArrowUp", { isMultiline: false }), null);
});

test("erases to the start of a word or a line", () => {
    assert.equal(erasedTo("one two", 7, "Backspace", false), 4);
    assert.equal(erasedTo("one\ntwo three", 13, "Backspace", true), 4);
    assert.equal(erasedTo("one two", 0, "Delete", false), 3);
    assert.equal(erasedTo("one two\nthree", 0, "Delete", true), 7);
});

test("erases to the edge of the row in a box that wraps", () => {
    assert.equal(erasedTo("one two three four", 11, "Backspace", true, inBoxOf(8)), 8);
    assert.equal(erasedTo("one two three four", 9, "Delete", true, inBoxOf(8)), 13);
    assert.equal(erasedTo("one two three four", 11, "Backspace", false, inBoxOf(8)), 8);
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

test("a letter with very many accents does not hold up a key", () => {
    const down = { key: "ArrowDown", byWord: false, isExtending: false, isMultiline: true };
    for (const accents of [30, 60, 300]) {
        const value = `x\na${"\u0301".repeat(accents)}`;
        const next = moveCaret(value, { anchor: 1, focus: 1 }, down, (_line, offsets) =>
            offsets.map((at) => ({ row: 0, x: at === 0 ? 0 : 1 })),
        );
        assert.equal(next?.focus, value.length);
    }
});

test("up and down find their column in a row that runs both ways", () => {
    const row = `aaa ${"\u05d0".repeat(9)} ${"z".repeat(64)}`;
    const measure: Measure = (line, offsets) =>
        offsets.map((at) => ({ row: 0, x: line === row && at >= 4 && at < 13 ? 17 - at : at }));
    const down = { key: "ArrowDown", byWord: false, isExtending: false, isMultiline: true };
    const next = moveCaret(`abcdefgh\n${row}`, { anchor: 5, focus: 5 }, down, measure);
    assert.equal(next?.focus, 9 + 12);
});
