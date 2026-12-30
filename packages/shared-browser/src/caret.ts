export type Caret = { anchor: number; focus: number; x?: number };

export type Place = { row: number; x: number };

export type Measure = (line: string, offsets: number[]) => Place[];

export type CaretKey = {
    key: string;
    byWord: boolean;
    isExtending: boolean;
    isMultiline: boolean;
};

const NEARBY = 64;
const MARKS = 24;

export const byColumn: Measure = (_line, offsets) => offsets.map((x) => ({ row: 0, x }));

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const characterBefore = (value: string, at: number): number => {
    const start = Math.max(0, at - NEARBY);
    const last = [...characters.segment(value.slice(start, at))].at(-1);
    return last ? start + last.index : at;
};

export const characterAfter = (value: string, at: number): number => {
    const [first] = characters.segment(value.slice(at, at + NEARBY));
    return at + (first?.segment.length ?? 0);
};

const characterAt = (value: string, at: number): number => {
    const start = Math.max(0, at - NEARBY);
    return start + (characters.segment(value.slice(start, at + NEARBY)).containing(at - start)?.index ?? at - start);
};

const wordBefore = (value: string, at: number): number => {
    let start = at;
    let isInWord = false;
    while (start > 0) {
        const previous = start - ((value.codePointAt(start - 2) ?? 0) > 0xffff ? 2 : 1);
        const isWordPart = /[\p{L}\p{M}\p{N}_]/u.test(value.slice(previous, start));
        if (isInWord && !isWordPart) break;
        isInWord = isWordPart;
        start = previous;
    }
    return start;
};

const wordAfter = (value: string, at: number): number =>
    at + (/^[^\p{L}\p{M}\p{N}_]*[\p{L}\p{M}\p{N}_]*/u.exec(value.slice(at))?.[0].length ?? 0);

const lineStart = (value: string, at: number): number => (at === 0 ? 0 : value.lastIndexOf("\n", at - 1) + 1);

const lineEnd = (value: string, at: number): number => {
    const end = value.indexOf("\n", at);
    return end === -1 ? value.length : end;
};

const marksBetween = (line: string, low: number, high: number): number[] => {
    const marks = [low];
    const step = Math.max(1, (high - low) / MARKS);
    for (let at = low + step; at < high; at += step) {
        const mark = characterAt(line, Math.floor(at));
        if (mark > marks[marks.length - 1]) marks.push(mark);
    }
    return high > low ? [...marks, high] : marks;
};

const nearest = (line: string, goal: Place, measure: Measure): number => {
    let low = 0;
    let high = line.length;
    for (;;) {
        const offsets = marksBetween(line, low, high);
        const places = measure(line, offsets);
        const past = places.findIndex(({ row, x }) => row > goal.row || (row === goal.row && x >= goal.x));
        if (past === -1) return high;
        if (past === 0) return low;
        const [before, after] = [places[past - 1], places[past]];
        const isExact = high - low <= MARKS || offsets.length === 2;
        low = offsets[past - 1];
        high = offsets[past];
        if (!isExact) continue;
        if (before.row !== goal.row) return high;
        return after.row !== goal.row || goal.x - before.x < after.x - goal.x ? low : high;
    }
};

type Line = { start: number; end: number; text: string };

const lineAt = (value: string, at: number): Line => {
    const start = lineStart(value, at);
    const end = lineEnd(value, at);
    return { start, end, text: value.slice(start, end) };
};

const rowEdge = (value: string, at: number, x: number, measure: Measure): number => {
    const { start, text } = lineAt(value, at);
    const [{ row }] = measure(text, [at - start]);
    return start + nearest(text, { row, x }, measure);
};

const rowStart = (value: string, at: number, measure: Measure): number => rowEdge(value, at, -Infinity, measure);

const rowEnd = (value: string, at: number, measure: Measure): number => rowEdge(value, at, Infinity, measure);

const rowAbove = (value: string, at: number, goalX: number | undefined, measure: Measure) => {
    const { start, text } = lineAt(value, at);
    const [here] = measure(text, [at - start]);
    const x = goalX ?? here.x;
    if (here.row > 0) return { focus: start + nearest(text, { row: here.row - 1, x }, measure), x };
    if (start === 0) return { focus: 0, x };
    const above = lineAt(value, start - 1);
    const [{ row }] = measure(above.text, [above.text.length]);
    return { focus: above.start + nearest(above.text, { row, x }, measure), x };
};

const rowBelow = (value: string, at: number, goalX: number | undefined, measure: Measure) => {
    const { start, end, text } = lineAt(value, at);
    const [here, last] = measure(text, [at - start, text.length]);
    const x = goalX ?? here.x;
    if (here.row < last.row) return { focus: start + nearest(text, { row: here.row + 1, x }, measure), x };
    if (end === value.length) return { focus: end, x };
    const below = lineAt(value, end + 1);
    return { focus: below.start + nearest(below.text, { row: 0, x }, measure), x };
};

const destination = (
    value: string,
    { anchor, focus, x }: Caret,
    key: CaretKey,
    measure: Measure,
): { focus: number; x?: number } | null => {
    const first = key.isExtending ? focus : Math.min(anchor, focus);
    const last = key.isExtending ? focus : Math.max(anchor, focus);
    const isLeavingSelection = first !== last && !key.byWord;
    switch (key.key) {
        case "ArrowLeft":
            if (isLeavingSelection) return { focus: first };
            return { focus: key.byWord ? wordBefore(value, focus) : characterBefore(value, focus) };
        case "ArrowRight":
            if (isLeavingSelection) return { focus: last };
            return { focus: key.byWord ? wordAfter(value, focus) : characterAfter(value, focus) };
        case "ArrowUp":
            return key.isMultiline ? rowAbove(value, first, x, measure) : null;
        case "ArrowDown":
            return key.isMultiline ? rowBelow(value, last, x, measure) : null;
        case "Home":
            return { focus: key.byWord ? 0 : rowStart(value, first, measure) };
        case "End":
            return { focus: key.byWord ? value.length : rowEnd(value, last, measure) };
        default:
            return null;
    }
};

export const moveCaret = (value: string, caret: Caret, key: CaretKey, measure = byColumn): Caret | null => {
    const next = destination(value, caret, key, measure);
    return next && { ...next, anchor: key.isExtending ? caret.anchor : next.focus };
};

export const erasedTo = (value: string, at: number, key: string, isWholeLine: boolean, measure = byColumn): number => {
    if (key === "Backspace") return isWholeLine ? rowStart(value, at, measure) : wordBefore(value, at);
    return isWholeLine ? rowEnd(value, at, measure) : wordAfter(value, at);
};
