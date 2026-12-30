export type Caret = { anchor: number; focus: number };

export type CaretKey = {
    key: string;
    byWord: boolean;
    isExtending: boolean;
    isMultiline: boolean;
};

const NEARBY = 64;

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const characterBefore = (value: string, at: number): number => {
    const start = Math.max(0, at - NEARBY);
    const last = [...characters.segment(value.slice(start, at))].at(-1);
    return last ? start + last.index : at;
};

const characterAfter = (value: string, at: number): number => {
    const [first] = characters.segment(value.slice(at, at + NEARBY));
    return at + (first?.segment.length ?? 0);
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

const lineAbove = (value: string, at: number): number => {
    const start = lineStart(value, at);
    if (start === 0) return 0;
    return Math.min(lineStart(value, start - 1) + at - start, start - 1);
};

const lineBelow = (value: string, at: number): number => {
    const end = lineEnd(value, at);
    if (end === value.length) return end;
    return Math.min(end + 1 + at - lineStart(value, at), lineEnd(value, end + 1));
};

const destination = (value: string, { anchor, focus }: Caret, key: CaretKey): number | null => {
    const isLeavingSelection = anchor !== focus && !key.isExtending && !key.byWord;
    switch (key.key) {
        case "ArrowLeft":
            if (isLeavingSelection) return Math.min(anchor, focus);
            return key.byWord ? wordBefore(value, focus) : characterBefore(value, focus);
        case "ArrowRight":
            if (isLeavingSelection) return Math.max(anchor, focus);
            return key.byWord ? wordAfter(value, focus) : characterAfter(value, focus);
        case "ArrowUp":
            return key.isMultiline ? lineAbove(value, focus) : null;
        case "ArrowDown":
            return key.isMultiline ? lineBelow(value, focus) : null;
        case "Home":
            return key.byWord ? 0 : lineStart(value, focus);
        case "End":
            return key.byWord ? value.length : lineEnd(value, focus);
        default:
            return null;
    }
};

export const moveCaret = (value: string, caret: Caret, key: CaretKey): Caret | null => {
    const focus = destination(value, caret, key);
    return focus === null ? null : { anchor: key.isExtending ? caret.anchor : focus, focus };
};

export const erasedTo = (value: string, at: number, key: string, isWholeLine: boolean): number => {
    if (key === "Backspace") return isWholeLine ? lineStart(value, at) : wordBefore(value, at);
    return isWholeLine ? lineEnd(value, at) : wordAfter(value, at);
};
