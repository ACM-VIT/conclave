import { isMixed, levelsOf, RIGHT_TO_LEFT } from "./bidi.js";
import {
    byColumn,
    characterAfter,
    characterBefore,
    erasedTo,
    moveCaret,
    type Caret,
    type Layout,
    type Measure,
} from "./caret.js";
import { blockAround, richLineAt, spotAt, type Run } from "./richLine.js";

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

const dress = (element: HTMLElement, style: CSSStyleDeclaration): void => {
    for (const name of TEXT_STYLES) element.style.setProperty(name, style.getPropertyValue(name));
};

const wrapping = ({ whiteSpace }: CSSStyleDeclaration): string => (["nowrap", "pre"].includes(whiteSpace) ? "pre" : "pre-wrap");

const copyOf = (element: HTMLElement) => {
    const style = getComputedStyle(element);
    const rowHeight = LINE_HEIGHT * parseFloat(style.fontSize);
    const host = document.createElement("div");
    host.style.cssText =
        "all:initial!important;position:fixed!important;top:0!important;left:0!important;visibility:hidden!important";
    const box = document.createElement("div");
    dress(box, style);
    box.style.width = `${element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)}px`;
    box.style.whiteSpace = wrapping(style);
    box.style.lineHeight = `${rowHeight}px`;
    box.style.fontVariantLigatures = "none";
    host.attachShadow({ mode: "closed" }).append(box);
    return { host, box, style, rowHeight };
};

const holderOf = ({ style, width }: Run): HTMLElement => {
    const holder = document.createElement("span");
    dress(holder, style);
    holder.style.verticalAlign = "top";
    holder.style.whiteSpace = wrapping(style);
    if (width !== undefined) {
        holder.style.display = "inline-block";
        holder.style.width = `${width}px`;
    }
    return holder;
};

const isLineRightToLeft = (line: string, { direction, unicodeBidi }: CSSStyleDeclaration): boolean => {
    const letter = unicodeBidi === "plaintext" ? /\p{L}/u.exec(line)?.[0] : undefined;
    return letter ? RIGHT_TO_LEFT.test(letter) : direction === "rtl";
};

const byRow =
    (element: HTMLElement, runs?: Run[]): Measure =>
    (line, offsets) => {
        const { host, box, style, rowHeight } = copyOf(element);
        const isRightToLeft = isLineRightToLeft(line, style);
        const levels = levelsOf(line, isRightToLeft);
        const endsInSpace = /\s$/.test(line);
        const text = endsInSpace ? line : line + (isRightToLeft ? RIGHT_TO_LEFT_MARK : LEFT_TO_RIGHT_MARK);
        const last = characterBefore(text, text.length);
        const starts = [...new Set(offsets.map((offset) => Math.min(offset, last)))];
        const marks = new Map<number, HTMLElement>();
        let written = 0;
        const write = (holder: HTMLElement, end: number) => {
            for (const start of starts.filter((at) => at >= written && at < end)) {
                const mark = document.createElement("span");
                mark.textContent = text.slice(start, Math.min(characterAfter(text, start), end));
                holder.append(text.slice(written, start), mark);
                marks.set(start, mark);
                written = start + mark.textContent.length;
            }
            holder.append(text.slice(written, end));
            written = end;
        };
        for (const run of runs ?? []) {
            const holder = holderOf(run);
            box.append(holder);
            write(holder, written + run.text.length);
        }
        write(box, text.length);
        document.documentElement.append(host);
        try {
            const origin = box.getBoundingClientRect();
            return offsets.map((offset) => {
                const mark = marks.get(Math.min(offset, last)) as HTMLElement;
                const { top, left, right, height } = mark.getBoundingClientRect();
                if (height === 0) throw new Error("The browser did not lay out the text");
                const isRightEdge = endsInSpace && offset > last ? !isRightToLeft : levels[offset] === "1";
                return { row: Math.floor((top - origin.top) / rowHeight), x: (isRightEdge ? right : left) - origin.left };
            });
        } finally {
            host.remove();
        }
    };

const laidOut = <T>(element: HTMLElement, isOneRow: boolean, act: (layout: Layout) => T, runs?: Run[]): T => {
    const style = getComputedStyle(element);
    const flat: Layout = { measure: byColumn, isRightToLeft: (line) => isLineRightToLeft(line, style) };
    if (isOneRow) return act(flat);
    try {
        return act({ ...flat, measure: byRow(element, runs) });
    } catch {
        return act(flat);
    }
};

const laidOutField = <T>(field: Field, act: (layout: Layout) => T): T =>
    laidOut(field, field instanceof HTMLInputElement, act);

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
            const next = laidOutField(field, (layout) => moveCaret(value, from, move, layout));
            if (!next) return;
            event.preventDefault();
            place(field, next);
            lastMove = { field, value, caret: next };
        });
        return;
    }
    if (caret.anchor !== caret.focus || field.readOnly) return;
    const focus = laidOutField(field, ({ measure }) => erasedTo(value, caret.focus, key, shiftKey, measure));
    const erased = { anchor: caret.focus, focus };
    place(field, erased);
    afterThePage(event, (isPrevented) => {
        if (isPrevented && isAt(field, value, erased)) place(field, caret);
    });
};

const editingHost = (element: HTMLElement): HTMLElement => {
    let host = element;
    while (host.parentElement?.isContentEditable) host = host.parentElement;
    return host;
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

const moveInMixedLine = (
    key: string,
    byWord: boolean,
    editor: HTMLElement,
    block: HTMLElement,
    selection: Selection,
    step: () => void,
): boolean => {
    const { focusNode: node, focusOffset: offset } = selection;
    const line = node && selection.isCollapsed && richLineAt(block, { node, offset });
    if (!line) return false;
    const isRightToLeft = isLineRightToLeft(line.text, getComputedStyle(block));
    if (!isMixed(levelsOf(line.text, isRightToLeft), isRightToLeft)) return false;
    const move = { key, byWord, isExtending: false, isMultiline: false };
    const caret = { anchor: line.at, focus: line.at };
    const next = laidOut(block, false, (layout) => moveCaret(line.text, caret, move, layout), line.runs)?.focus ?? line.at;
    const isAtEdge = next === line.at;
    const isOnward = (key === "ArrowRight") !== isRightToLeft;
    const spot = spotAt(line, isAtEdge ? (isOnward ? line.text.length : 0) : next, editor);
    if (!spot) return true;
    selection.collapse(spot.node, spot.offset);
    if (!isAtEdge) return true;
    const { focusNode: edgeNode, focusOffset: edgeOffset } = selection;
    step();
    if (selection.focusNode === edgeNode && selection.focusOffset === edgeOffset) selection.collapse(node, offset);
    return true;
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
            const isSideways = key === "ArrowLeft" || key === "ArrowRight";
            const block = blockAround(focusNode) ?? editor;
            const isTurned = isSideways && isLineRightToLeft(focusNode.textContent ?? "", getComputedStyle(block));
            const direction = (move.direction === "forward") !== isTurned ? "forward" : "backward";
            const step = () => {
                selection.modify(shiftKey ? "extend" : "move", direction, ctrlKey ? move.far : move.granularity);
                if (!editor.contains(selection.focusNode)) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
            };
            if (!isSideways || shiftKey || !moveInMixedLine(key, ctrlKey, editor, block, selection, step)) step();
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
            if (selection) inRichText(event, editingHost(target), selection);
        }
    },
    true,
);
