import assert from "node:assert/strict";
import test from "node:test";
import { inVisualOrder, levelsOf } from "../src/bidi.js";
import { byColumn, erasedTo, moveCaret, type CaretKey, type Layout, type Measure } from "../src/caret.js";

const laidOutBy = (measure: Measure, isRightToLeft = false): Layout => ({ measure, isRightToLeft: () => isRightToLeft });

const IN_ENGLISH = laidOutBy(byColumn);
const IN_HEBREW = laidOutBy(byColumn, true);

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

const press = (marked: string, key: string, options: Partial<CaretKey> = {}, layout = IN_ENGLISH) => {
    const { value, caret } = read(marked);
    const pressed = { key, byWord: false, isExtending: false, isMultiline: true, ...options };
    const next = moveCaret(value, caret, pressed, layout);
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
    test(`in a box that wraps, the cursor moves ${name}`, () => assert.equal(press(from, key, options, laidOutBy(inBoxOf(8))), to));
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
        laidOutBy(measure),
    );
    assert.equal(next?.focus, at + 8);
    assert.ok(layouts <= 6, `${layouts} layouts`);
});

for (const [name, from, key, options, to, layout] of [
    ["on in Hebrew", "ש|לום", "ArrowLeft", {}, "של|ום", IN_HEBREW],
    ["back in Hebrew", "של|ום", "ArrowRight", {}, "ש|לום", IN_HEBREW],
    ["on in Hebrew in an English field", "ש|לום", "ArrowLeft", {}, "של|ום", IN_ENGLISH],
    ["on in Arabic", "م|رحبا", "ArrowLeft", {}, "مر|حبا", IN_HEBREW],
    ["over a Hebrew letter with its vowels", "|שָׁלום", "ArrowLeft", {}, "שָׁ|לום", IN_HEBREW],
    ["nowhere past the end of Hebrew", "שלום|", "ArrowLeft", {}, "שלום|", IN_HEBREW],
    ["nowhere before the start of Hebrew", "|שלום", "ArrowRight", {}, "|שלום", IN_HEBREW],
    ["on in English in a Hebrew field", "o|ne", "ArrowRight", {}, "on|e", IN_HEBREW],
    ["on in a number in a Hebrew field", "אב 1|23 גד", "ArrowRight", {}, "אב 12|3 גד", IN_HEBREW],
    ["into the left end of Hebrew", "abc| אבג def", "ArrowRight", {}, "abc אב|ג def", IN_ENGLISH],
    ["out of the right end of Hebrew", "abc |אבג def", "ArrowRight", {}, "abc אבג |def", IN_ENGLISH],
    ["into the right end of English", "אב| cd הו", "ArrowLeft", {}, "אב c|d הו", IN_HEBREW],
    ["a word on in Hebrew", "|שלום עולם", "ArrowLeft", { byWord: true }, "שלום| עולם", IN_HEBREW],
    ["a word back in Hebrew", "שלום עולם|", "ArrowRight", { byWord: true }, "שלום |עולם", IN_HEBREW],
    ["to the left of a Hebrew selection", "ש[לו|ם", "ArrowLeft", {}, "שלו|ם", IN_HEBREW],
    ["to the right of a Hebrew selection", "ש[לו|ם", "ArrowRight", {}, "ש|לום", IN_HEBREW],
    ["to the left of Hebrew selected in an English field", "a ש[לו|ם", "ArrowLeft", {}, "a שלו|ם", IN_ENGLISH],
    ["selecting on in Hebrew", "ש|לום", "ArrowLeft", { isExtending: true }, "ש[ל|ום", IN_HEBREW],
    ["selecting a word on in Hebrew", "|שלום עולם", "ArrowLeft", { byWord: true, isExtending: true }, "[שלום| עולם", IN_HEBREW],
    ["to the next line of Hebrew", "שלום|\nעולם", "ArrowLeft", {}, "שלום\n|עולם", IN_HEBREW],
    ["to the line of Hebrew before", "שלום\n|עולם", "ArrowRight", {}, "שלום|\nעולם", IN_HEBREW],
] as const) {
    test(`the cursor moves ${name}`, () => assert.equal(press(from, key, options, layout), to));
}

const drawnIn = (row: string, isRightToLeft: boolean): Map<number, number> => {
    const levels = levelsOf(row, isRightToLeft);
    const letters = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(row)];
    const offsets = [...letters.map(({ index }) => index), row.length];
    const order = inVisualOrder(offsets.map((at) => ({ at, level: levels[at] })));
    let x = 0;
    return new Map(
        order.map(({ at, level }) => {
            const left = x;
            if (at < row.length) x += 1;
            return [at, level === "1" ? x : left];
        }),
    );
};

const walk = (value: string, key: string, byWord: boolean, layout: Layout): number[] => {
    const pressed = { key, byWord, isExtending: false, isMultiline: true };
    const isBackward = (key === "ArrowRight") === layout.isRightToLeft(value);
    const visited: number[] = [];
    let at = isBackward ? value.length : 0;
    while (!visited.includes(at)) {
        visited.push(at);
        at = moveCaret(value, { anchor: at, focus: at }, pressed, layout)?.focus ?? at;
    }
    return visited;
};

const ROWS_BOTH_WAYS = [
    "abc אבג def",
    "אב cd הו",
    "אב 12 הו",
    "Note: שלום עולם, 12:30 and more",
    "הערה: hello world 1,250.50 כאן",
    "مرحبا hello ١٢٣ عالم 45%",
    "שלום",
    "hello",
    "a שָׁלוֹם b",
    "אבa",
    "aבג",
    "hi 👨‍👩‍👧 שלום 👍",
];

for (const isRightToLeft of [false, true]) {
    for (const row of ROWS_BOTH_WAYS) {
        test(`every press goes the way of its arrow in "${row}" in ${isRightToLeft ? "a Hebrew" : "an English"} field`, () => {
            const drawn = drawnIn(row, isRightToLeft);
            const layout = isRightToLeft ? IN_HEBREW : IN_ENGLISH;
            const edges = [Math.min(...drawn.values()), Math.max(...drawn.values())];
            for (const [key, way, edge] of [["ArrowLeft", -1, edges[0]], ["ArrowRight", 1, edges[1]]] as const) {
                for (const byWord of [false, true]) {
                    for (const [at, x] of drawn) {
                        const pressed = { key, byWord, isExtending: false, isMultiline: true };
                        const next = moveCaret(row, { anchor: at, focus: at }, pressed, layout)?.focus ?? -1;
                        const moved = ((drawn.get(next) ?? NaN) - x) * way;
                        assert.ok(x === edge ? moved === 0 : moved > 0, `${key} from ${at} to ${next}`);
                        assert.ok(byWord || moved <= 2, `${key} from ${at} to ${next}`);
                    }
                }
            }
        });
    }
}

const PARAGRAPHS_BOTH_WAYS = [
    "one שלום two עולם three\nטוב four מאוד 12 five",
    "one two שלום עולם טוב מאוד three four 12 חמש five שש six",
    "שלום עולם one two three four five טוב מאוד",
    "one שלום  עולם  \n\nטוב one  two  ",
];

test("arrows walk through every row of a paragraph that runs both ways, and back", () => {
    for (const value of PARAGRAPHS_BOTH_WAYS) {
        for (const columns of [8, 10, 14, 20]) {
            const rows: number[] = [];
            let [start, firstRow] = [0, 0];
            for (const line of value.split("\n")) {
                const places = inBoxOf(columns)(line, [...line, ""].map((_letter, at) => at));
                places.forEach(({ row }, at) => (rows[start + at] = firstRow + row));
                start += line.length + 1;
                firstRow = Math.max(...rows) + 1;
            }
            const all = [...new Set(rows)];
            for (const isRightToLeft of [false, true]) {
                for (const key of ["ArrowLeft", "ArrowRight"]) {
                    for (const byWord of [false, true]) {
                        const visited = walk(value, key, byWord, laidOutBy(inBoxOf(columns), isRightToLeft)).map((at) => rows[at]);
                        const passed = visited.filter((row, index) => row !== visited[index - 1]);
                        const isBackward = (key === "ArrowRight") === isRightToLeft;
                        assert.deepEqual(passed, isBackward ? all.toReversed() : all, `${key} in ${columns} columns of ${value}`);
                    }
                }
            }
        }
    }
});

test("arrows do not measure text that runs the way of its field", () => {
    const measure: Measure = () => assert.fail("measured");
    assert.equal(press("one| two", "ArrowRight", {}, laidOutBy(measure)), "one |two");
    assert.equal(press("one| two", "ArrowRight", { byWord: true }, laidOutBy(measure)), "one two|");
    assert.equal(press("ש|לום עולם", "ArrowLeft", {}, laidOutBy(measure, true)), "של|ום עולם");
});

test("a long paragraph that runs both ways does not hold up a key", () => {
    const paragraph = "one שלום two עולם ".repeat(2_500);
    const starts = [0, 18 * 1_250 + 3, 18 * 1_250 + 4, paragraph.length];
    for (const isRightToLeft of [false, true]) {
        for (const from of starts) {
            for (const key of ["ArrowLeft", "ArrowRight"]) {
                for (const byWord of [false, true]) {
                    let layouts = 0;
                    const measure: Measure = (line, offsets) => {
                        layouts += 1;
                        assert.ok(offsets.length <= 202);
                        return inBoxOf(20)(line, offsets);
                    };
                    const pressed = { key, byWord, isExtending: false, isMultiline: true };
                    const next = moveCaret(paragraph, { anchor: from, focus: from }, pressed, laidOutBy(measure, isRightToLeft));
                    assert.ok(next && Math.abs(next.focus - from) < 40, `${key} from ${from} to ${next?.focus}`);
                    assert.ok(layouts <= 8, `${layouts} layouts`);
                }
            }
        }
    }
});

test("arrows cross a letter with very many accents next to text that runs the other way", () => {
    for (const accents of [30, 60, 300]) {
        const hebrew = `אב${"\u05b8".repeat(accents)}cd`;
        const english = `ab${"\u0301".repeat(accents)}גד`;
        assert.equal(walk(hebrew, "ArrowLeft", false, IN_HEBREW).at(-1), hebrew.indexOf("c"));
        assert.equal(walk(hebrew, "ArrowRight", false, IN_HEBREW).at(-1), 0);
        assert.equal(walk(english, "ArrowRight", false, IN_ENGLISH).at(-1), english.indexOf("ג"));
        assert.equal(walk(english, "ArrowLeft", false, IN_ENGLISH).at(-1), 0);
    }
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
        const measure: Measure = (_line, offsets) => offsets.map((at) => ({ row: 0, x: at === 0 ? 0 : 1 }));
        const next = moveCaret(value, { anchor: 1, focus: 1 }, down, laidOutBy(measure));
        assert.equal(next?.focus, value.length);
    }
});

test("up and down find their column in a row that runs both ways", () => {
    const row = `aaa ${"\u05d0".repeat(9)} ${"z".repeat(64)}`;
    const measure: Measure = (line, offsets) =>
        offsets.map((at) => ({ row: 0, x: line === row && at >= 4 && at < 13 ? 17 - at : at }));
    const down = { key: "ArrowDown", byWord: false, isExtending: false, isMultiline: true };
    const next = moveCaret(`abcdefgh\n${row}`, { anchor: 5, focus: 5 }, down, laidOutBy(measure));
    assert.equal(next?.focus, 9 + 12);
});
