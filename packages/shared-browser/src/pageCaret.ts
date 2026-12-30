import { byColumn, characterAfter, characterBefore, erasedTo, moveCaret, type Caret, type Measure } from "./caret.js";

type Field = HTMLInputElement | HTMLTextAreaElement;
type Direction = "backward" | "forward";

const MOVES: Record<string, { direction: Direction; granularity: string; far: string }> = {
    ArrowLeft: { direction: "backward", granularity: "character", far: "word" },
    ArrowRight: { direction: "forward", granularity: "character", far: "word" },
    ArrowUp: { direction: "backward", granularity: "line", far: "line" },
    ArrowDown: { direction: "forward", granularity: "line", far: "line" },
    Home: { direction: "backward", granularity: "lineboundary", far: "documentboundary" },
    End: { direction: "forward", granularity: "lineboundary", far: "documentboundary" },
};

const TEXT_STYLES = [
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "font-stretch",
    "letter-spacing",
    "word-spacing",
    "overflow-wrap",
    "word-break",
    "text-align",
    "text-transform",
    "tab-size",
    "direction",
    "unicode-bidi",
];
const LEFT_TO_RIGHT_MARK = "\u200e";
const RIGHT_TO_LEFT_MARK = "\u200f";
const LINE_HEIGHT = 4;
const NEARBY = 64;
const RIGHT_TO_LEFT = /[\u0590-\u065f\u066a-\u06ef\u06fa-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

const runsLeft = (text: string, at: number, isRightToLeft: boolean): boolean => {
    const isLeftward = (letter: string | undefined) => (letter ? RIGHT_TO_LEFT.test(letter) : isRightToLeft);
    const next = /[\p{L}\p{N}]/u.exec(text.slice(at, at + NEARBY));
    if (next?.index === 0) return RIGHT_TO_LEFT.test(next[0]);
    const before = isLeftward(text.slice(Math.max(0, at - NEARBY), at).match(/\p{L}/gu)?.at(-1));
    const isNumber = next !== null && /\p{N}/u.test(next[0]);
    const after = isNumber ? before : isLeftward(next?.[0]);
    return before === after ? before : isRightToLeft;
};

const isField = (target: EventTarget | undefined): target is Field =>
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.selectionStart !== null;

const caretOf = (field: Field): Caret => {
    const start = field.selectionStart ?? 0;
    const end = field.selectionEnd ?? start;
    return field.selectionDirection === "backward" ? { anchor: end, focus: start } : { anchor: start, focus: end };
};

const isAt = (field: Field, value: string, { anchor, focus }: Caret): boolean => {
    const now = caretOf(field);
    return field.value === value && now.anchor === anchor && now.focus === focus;
};

const place = (field: Field, { anchor, focus }: Caret): void =>
    field.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? "backward" : "forward");

const copyOf = (field: HTMLTextAreaElement) => {
    const style = getComputedStyle(field);
    const host = document.createElement("div");
    host.style.cssText =
        "all:initial!important;position:fixed!important;top:0!important;left:0!important;visibility:hidden!important";
    const box = document.createElement("div");
    for (const name of TEXT_STYLES) box.style.setProperty(name, style.getPropertyValue(name));
    box.style.width = `${field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)}px`;
    box.style.whiteSpace = ["nowrap", "pre"].includes(style.whiteSpace) ? "pre" : "pre-wrap";
    box.style.lineHeight = `${LINE_HEIGHT}`;
    box.style.fontVariantLigatures = "none";
    host.attachShadow({ mode: "closed" }).append(box);
    return { host, box, style, rowHeight: LINE_HEIGHT * parseFloat(style.fontSize) };
};

const isLineRightToLeft = (line: string, { direction, unicodeBidi }: CSSStyleDeclaration): boolean => {
    const letter = unicodeBidi === "plaintext" ? /\p{L}/u.exec(line)?.[0] : undefined;
    return letter ? RIGHT_TO_LEFT.test(letter) : direction === "rtl";
};

const byRow =
    (field: HTMLTextAreaElement): Measure =>
    (line, offsets) => {
        const { host, box, style, rowHeight } = copyOf(field);
        const isRightToLeft = isLineRightToLeft(line, style);
        const mayRunLeft = isRightToLeft || RIGHT_TO_LEFT.test(line);
        const endsInSpace = /\s$/.test(line);
        const text = endsInSpace ? line : line + (isRightToLeft ? RIGHT_TO_LEFT_MARK : LEFT_TO_RIGHT_MARK);
        const last = characterBefore(text, text.length);
        const marks = new Map(
            offsets.map((offset) => {
                const start = Math.min(offset, last);
                const mark = document.createElement("span");
                mark.textContent = text.slice(start, characterAfter(text, start));
                return [start, mark] as const;
            }),
        );
        let written = 0;
        for (const [start, mark] of marks) {
            box.append(text.slice(written, start), mark);
            written = start + (mark.textContent?.length ?? 0);
        }
        box.append(text.slice(written));
        document.documentElement.append(host);
        try {
            const origin = box.getBoundingClientRect();
            return offsets.map((offset) => {
                const mark = marks.get(Math.min(offset, last)) as HTMLElement;
                const { top, left, right, height } = mark.getBoundingClientRect();
                if (height === 0) throw new Error("The browser did not lay out the text");
                const isRightEdge = endsInSpace && offset > last ? !isRightToLeft : mayRunLeft && runsLeft(line, offset, isRightToLeft);
                return { row: Math.floor((top - origin.top) / rowHeight), x: (isRightEdge ? right : left) - origin.left };
            });
        } finally {
            host.remove();
        }
    };

const measured = <T>(field: Field, act: (measure: Measure) => T): T => {
    if (field instanceof HTMLInputElement) return act(byColumn);
    try {
        return act(byRow(field));
    } catch {
        return act(byColumn);
    }
};

let lastMove: { field: Field; value: string; caret: Caret } | null = null;

const goalOf = (field: Field, { focus }: Caret): number | undefined =>
    lastMove?.field === field && lastMove.value === field.value && lastMove.caret.focus === focus ? lastMove.caret.x : undefined;

const afterThePage = (event: KeyboardEvent, act: (isPrevented: boolean) => void): void => {
    const finish = () => {
        removeEventListener("keydown", finish);
        clearTimeout(timer);
        act(event.defaultPrevented);
    };
    const timer = setTimeout(finish, 0);
    addEventListener("keydown", finish);
};

const inField = (event: KeyboardEvent, field: Field): void => {
    const { key, ctrlKey, shiftKey } = event;
    const { value } = field;
    const caret = caretOf(field);
    if (key in MOVES) {
        afterThePage(event, (isPrevented) => {
            if (isPrevented || !isAt(field, value, caret)) return;
            const isMultiline = field instanceof HTMLTextAreaElement;
            const move = { key, byWord: ctrlKey, isExtending: shiftKey, isMultiline };
            const from = { ...caret, x: goalOf(field, caret) };
            const next = measured(field, (measure) => moveCaret(value, from, move, measure));
            if (!next) return;
            event.preventDefault();
            place(field, next);
            lastMove = { field, value, caret: next };
        });
        return;
    }
    if (caret.anchor !== caret.focus || field.readOnly) return;
    const focus = measured(field, (measure) => erasedTo(value, caret.focus, key, shiftKey, measure));
    const erased = { anchor: caret.focus, focus };
    place(field, erased);
    afterThePage(event, (isPrevented) => {
        if (isPrevented && isAt(field, value, erased)) place(field, caret);
    });
};

const watch = (editor: HTMLElement, selection: Selection): (() => boolean) => {
    const { textContent } = editor;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    return () =>
        editor.textContent === textContent &&
        selection.anchorNode === anchorNode &&
        selection.anchorOffset === anchorOffset &&
        selection.focusNode === focusNode &&
        selection.focusOffset === focusOffset;
};

const inRichText = (event: KeyboardEvent, editor: HTMLElement, selection: Selection): void => {
    const { key, ctrlKey, shiftKey } = event;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    if (!anchorNode || !focusNode) return;
    const move = MOVES[key];
    if (move) {
        const isUntouched = watch(editor, selection);
        afterThePage(event, (isPrevented) => {
            if (isPrevented || !isUntouched()) return;
            event.preventDefault();
            selection.modify(shiftKey ? "extend" : "move", move.direction, ctrlKey ? move.far : move.granularity);
        });
        return;
    }
    if (!selection.isCollapsed) return;
    selection.modify("extend", key === "Backspace" ? "backward" : "forward", shiftKey ? "lineboundary" : "word");
    const isUntouched = watch(editor, selection);
    afterThePage(event, (isPrevented) => {
        if (isPrevented && isUntouched()) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    });
};

for (const type of ["mousedown", "focusin"]) addEventListener(type, () => (lastMove = null), true);

addEventListener(
    "keydown",
    (event) => {
        if (!(event.key in MOVES) && event.key !== "Shift") lastMove = null;
        const isErasing = event.ctrlKey && (event.key === "Backspace" || event.key === "Delete");
        if (!event.isTrusted || event.altKey || event.metaKey || (!isErasing && !(event.key in MOVES))) return;
        const target = event.composedPath()[0];
        if (isField(target)) inField(event, target);
        else if (target instanceof HTMLElement && target.isContentEditable) {
            const selection = getSelection();
            if (selection) inRichText(event, target, selection);
        }
    },
    true,
);
