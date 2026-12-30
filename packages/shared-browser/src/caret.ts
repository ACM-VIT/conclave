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
const ROW = 200;

export const byColumn: Measure = (_line, offsets) => offsets.map((x) => ({ row: 0, x }));

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export const characterBefore = (value: string, at: number): number => {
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

const marksBetween = (line: string, low: number, high: number, count = MARKS): number[] => {
    const marks = [low];
    const step = Math.max(1, (high - low) / count);
    for (let at = low + step; at < high; at += step) {
        const mark = characterAt(line, Math.floor(at));
        if (mark > marks[marks.length - 1]) marks.push(mark);
    }
    return high > low ? [...marks, high] : marks;
};

const survey = (line: string, measure: Measure, at = 0) => {
    const known = new Map<number, Place>();
    const learn = (offsets: number[]): Place[] => {
        const missing = [...new Set(offsets)].filter((offset) => !known.has(offset)).sort((one, other) => one - other);
        if (missing.length > 0) measure(line, missing).forEach((place, index) => known.set(missing[index], place));
        return offsets.map((offset) => known.get(offset) as Place);
    };
    const [here, last] = learn([at, line.length, ...marksBetween(line, 0, line.length)]);

    const rowStarts = (rows: number[]): number[] => {
        for (;;) {
            const gaps = rows.map((row) => {
                const isAbove = (offset: number) => (known.get(offset) as Place).row < row;
                const offsets = [...known.keys()];
                const low = Math.max(-1, ...offsets.filter(isAbove));
                const high = Math.min(Infinity, ...offsets.filter((offset) => !isAbove(offset)));
                return { low, high };
            });
            const unread = gaps
                .flatMap(({ low, high }) => (low === -1 || high === Infinity ? [] : marksBetween(line, low, high)))
                .filter((offset) => !known.has(offset));
            if (unread.length === 0) return gaps.map(({ high }) => high);
            learn(unread);
        }
    };

    const rowEnd = (nextStart: number): number =>
        nextStart === Infinity ? line.length : characterBefore(line, nextStart);

    return {
        here,
        last,
        startOf: (row: number): number => rowStarts([row])[0],
        endOf: (row: number): number => rowEnd(rowStarts([row + 1])[0]),
        closest: ({ row, x }: Place): number => {
            const [start, nextStart] = rowStarts([row, row + 1]);
            let low = start;
            let high = rowEnd(nextStart);
            for (;;) {
                const offsets = marksBetween(line, low, high, ROW);
                const gaps = learn(offsets).map((place) => Math.abs(place.x - x));
                const best = gaps.lastIndexOf(Math.min(...gaps));
                const before = offsets[Math.max(0, best - 1)];
                const after = offsets[Math.min(offsets.length - 1, best + 1)];
                if (high - low <= ROW || (before === low && after === high)) return offsets[best];
                low = before;
                high = after;
            }
        },
    };
};

type Line = { start: number; end: number; text: string };

const lineAt = (value: string, at: number): Line => {
    const start = lineStart(value, at);
    const end = lineEnd(value, at);
    return { start, end, text: value.slice(start, end) };
};

const rowStart = (value: string, at: number, measure: Measure): number => {
    const { start, text } = lineAt(value, at);
    const rows = survey(text, measure, at - start);
    return start + rows.startOf(rows.here.row);
};

const rowEnd = (value: string, at: number, measure: Measure): number => {
    const { start, text } = lineAt(value, at);
    const rows = survey(text, measure, at - start);
    return start + rows.endOf(rows.here.row);
};

const rowAbove = (value: string, at: number, goalX: number | undefined, measure: Measure) => {
    const { start, text } = lineAt(value, at);
    const rows = survey(text, measure, at - start);
    const x = goalX ?? rows.here.x;
    if (rows.here.row > 0) return { focus: start + rows.closest({ row: rows.here.row - 1, x }), x };
    if (start === 0) return { focus: 0, x };
    const above = lineAt(value, start - 1);
    const rowsAbove = survey(above.text, measure);
    return { focus: above.start + rowsAbove.closest({ row: rowsAbove.last.row, x }), x };
};

const rowBelow = (value: string, at: number, goalX: number | undefined, measure: Measure) => {
    const { start, end, text } = lineAt(value, at);
    const rows = survey(text, measure, at - start);
    const x = goalX ?? rows.here.x;
    if (rows.here.row < rows.last.row) return { focus: start + rows.closest({ row: rows.here.row + 1, x }), x };
    if (end === value.length) return { focus: end, x };
    const below = lineAt(value, end + 1);
    return { focus: below.start + survey(below.text, measure).closest({ row: 0, x }), x };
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
