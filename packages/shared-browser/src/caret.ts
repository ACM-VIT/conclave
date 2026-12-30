import { inVisualOrder, isMixed, levelsOf, plainLevel, type Letter } from "./bidi.js";

export type Caret = { anchor: number; focus: number; x?: number };

export type Place = { row: number; x: number };

export type Measure = (line: string, offsets: number[]) => Place[];

export type Layout = { measure: Measure; isRightToLeft: (line: string) => boolean };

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

const inEnglish: Layout = { measure: byColumn, isRightToLeft: () => false };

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

const WORD_PART = /[\p{L}\p{M}\p{N}_]/u;

const wordBefore = (value: string, at: number): number => {
    let start = at;
    let isInWord = false;
    while (start > 0) {
        const previous = start - ((value.codePointAt(start - 2) ?? 0) > 0xffff ? 2 : 1);
        const isWordPart = WORD_PART.test(value.slice(previous, start));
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

type Direction = { isRightToLeft: boolean; levels: string };

const directionOf = (text: string, layout: Layout): Direction => {
    const isRightToLeft = layout.isRightToLeft(text);
    return { isRightToLeft, levels: levelsOf(text, isRightToLeft) };
};

const lettersOf = (
    text: string,
    { isRightToLeft, levels }: Direction,
    start: number,
    nextStart: number,
): Letter[] => {
    const isLast = nextStart === Infinity;
    const row = text.slice(start, isLast ? text.length : nextStart);
    const hangsFrom = isLast ? Infinity : start + row.trimEnd().length;
    const offsets = [...characters.segment(row)].map(({ index }) => start + index);
    if (isLast) offsets.push(text.length);
    return inVisualOrder(
        offsets.map((at) => ({ at, level: at < hangsFrom ? levels[at] : plainLevel(isRightToLeft) })),
    );
};

const isLeftward = (letter: Letter | undefined): boolean => letter?.level === "1";

const letterBeside = (row: Letter[], place: number, step: number): number => {
    const next = place + step;
    const [left, right] = step < 0 ? [row[next], row[place]] : [row[place], row[next]];
    const isSameSpot = isLeftward(left) && right !== undefined && !isLeftward(right);
    return isSameSpot && row[next + step] ? next + step : next;
};

const wordBeside = (text: string, row: Letter[], place: number, step: number): number => {
    const isWordPart = (at: number) => WORD_PART.test(String.fromCodePoint(text.codePointAt(row[at].at) ?? 0));
    let next = isLeftward(row[place]) === step < 0 ? place : place + step;
    while (row[next] && !isWordPart(next)) next += step;
    while (row[next] && isWordPart(next)) next += step;
    const passed = next - step;
    return !row[next] || isLeftward(row[passed]) !== step < 0 ? passed : next;
};

const along = (value: string, at: number, isForward: boolean, byWord: boolean): number => {
    if (byWord) return isForward ? wordAfter(value, at) : wordBefore(value, at);
    return isForward ? characterAfter(value, at) : characterBefore(value, at);
};

const isWithinOneRow = (text: string, from: number, to: number, measure: Measure): boolean => {
    const nextWord = text.slice(to).search(/\S/);
    const places = measure(text, [from, to, nextWord === -1 ? text.length : to + nextWord]);
    return places.every(({ row }) => row === places[0].row);
};

const entrance = (row: Letter[], isLeft: boolean): number => (isLeft ? row[row.length - 1] : row[0]).at;

const intoLine = ({ start, end, text }: Line, isFromAbove: boolean, isLeft: boolean, layout: Layout): number => {
    const direction = directionOf(text, layout);
    if (!isMixed(direction.levels, direction.isRightToLeft)) return isFromAbove ? start : end;
    const rows = survey(text, layout.measure);
    const row = isFromAbove ? 0 : rows.last.row;
    return start + entrance(lettersOf(text, direction, rows.startOf(row), rows.startOf(row + 1)), isLeft);
};

const beside = (value: string, at: number, isLeft: boolean, byWord: boolean, layout: Layout): number => {
    const { start, end, text } = lineAt(value, at);
    const direction = directionOf(text, layout);
    const { isRightToLeft, levels } = direction;
    const next = along(value, at, isLeft === (levels[at - start] === "1"), byWord);
    if (!isMixed(levels, isRightToLeft)) return next;
    const [low, high] = [Math.min(at, next) - start, Math.max(at, next) - start];
    const crossed = levels.slice(low, high + 1);
    const isOneRun = next !== at && low >= 0 && high <= text.length && crossed === crossed[0].repeat(crossed.length);
    if (isOneRun && (crossed[0] === plainLevel(isRightToLeft) || isWithinOneRow(text, low, high, layout.measure))) return next;

    const step = isLeft ? -1 : 1;
    const rows = survey(text, layout.measure, at - start);
    const lettersIn = (index: number) => lettersOf(text, direction, rows.startOf(index), rows.startOf(index + 1));
    const row = lettersIn(rows.here.row);
    const nearest = row.reduce((best, letter) => (letter.at <= at - start && letter.at > best ? letter.at : best), -1);
    const place = row.findIndex((letter) => letter.at === nearest);
    const word = byWord ? wordBeside(text, row, place, step) : place;
    const found = row[word === place ? letterBeside(row, place, step) : word];
    if (found) return start + found.at;

    const isDown = isLeft === isRightToLeft;
    const nextRow = rows.here.row + (isDown ? 1 : -1);
    if (nextRow >= 0 && nextRow <= rows.last.row) return start + entrance(lettersIn(nextRow), isLeft);
    if (isDown ? end === value.length : start === 0) return at;
    return intoLine(lineAt(value, isDown ? end + 1 : start - 1), isDown, isLeft, layout);
};

const runsLeft = (value: string, first: number, last: number, { isRightToLeft }: Layout): boolean => {
    const [front, back] = [first, last - 1].map((at) => {
        const { start, text } = lineAt(value, at);
        return levelsOf(text, isRightToLeft(text))[at - start] === "1";
    });
    return front === back ? front : isRightToLeft(lineAt(value, first).text);
};

const destination = (
    value: string,
    { anchor, focus, x }: Caret,
    key: CaretKey,
    layout: Layout,
): { focus: number; x?: number } | null => {
    const { measure } = layout;
    const first = key.isExtending ? focus : Math.min(anchor, focus);
    const last = key.isExtending ? focus : Math.max(anchor, focus);
    const isLeft = key.key === "ArrowLeft";
    switch (key.key) {
        case "ArrowLeft":
        case "ArrowRight":
            if (key.isExtending) {
                const isForward = isLeft === layout.isRightToLeft(lineAt(value, focus).text);
                return { focus: along(value, focus, isForward, key.byWord) };
            }
            if (first !== last && !key.byWord) return { focus: isLeft === runsLeft(value, first, last, layout) ? last : first };
            return { focus: beside(value, focus, isLeft, key.byWord, layout) };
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

export const moveCaret = (value: string, caret: Caret, key: CaretKey, layout = inEnglish): Caret | null => {
    const next = destination(value, caret, key, layout);
    return next && { ...next, anchor: key.isExtending ? caret.anchor : next.focus };
};

export const erasedTo = (value: string, at: number, key: string, isWholeLine: boolean, measure = byColumn): number => {
    if (key === "Backspace") return isWholeLine ? rowStart(value, at, measure) : wordBefore(value, at);
    return isWholeLine ? rowEnd(value, at, measure) : wordAfter(value, at);
};
