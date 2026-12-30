import { erasedTo, moveCaret, type Caret } from "./caret.js";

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

const isField = (target: EventTarget | undefined): target is Field =>
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.selectionStart !== null;

const caretOf = (field: Field): Caret => {
    const start = field.selectionStart ?? 0;
    const end = field.selectionEnd ?? start;
    return field.selectionDirection === "backward" ? { anchor: end, focus: start } : { anchor: start, focus: end };
};

const place = (field: Field, { anchor, focus }: Caret): void =>
    field.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? "backward" : "forward");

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
            const now = caretOf(field);
            if (isPrevented || field.value !== value || now.anchor !== caret.anchor || now.focus !== caret.focus) return;
            const next = moveCaret(value, caret, {
                key,
                byWord: ctrlKey,
                isExtending: shiftKey,
                isMultiline: field instanceof HTMLTextAreaElement,
            });
            if (!next) return;
            event.preventDefault();
            place(field, next);
        });
        return;
    }
    if (caret.anchor !== caret.focus || field.readOnly) return;
    place(field, { anchor: caret.focus, focus: erasedTo(value, caret.focus, key, shiftKey) });
    afterThePage(event, (isPrevented) => {
        if (isPrevented && field.value === value) place(field, caret);
    });
};

const inRichText = (event: KeyboardEvent, selection: Selection): void => {
    const { key, ctrlKey, shiftKey } = event;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    if (!anchorNode || !focusNode) return;
    const move = MOVES[key];
    if (move) {
        afterThePage(event, (isPrevented) => {
            const isUntouched =
                selection.anchorNode === anchorNode &&
                selection.anchorOffset === anchorOffset &&
                selection.focusNode === focusNode &&
                selection.focusOffset === focusOffset;
            if (isPrevented || !isUntouched) return;
            event.preventDefault();
            selection.modify(shiftKey ? "extend" : "move", move.direction, ctrlKey ? move.far : move.granularity);
        });
        return;
    }
    if (!selection.isCollapsed) return;
    selection.modify("extend", key === "Backspace" ? "backward" : "forward", shiftKey ? "lineboundary" : "word");
    afterThePage(event, (isPrevented) => {
        if (isPrevented) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    });
};

addEventListener(
    "keydown",
    (event) => {
        const isErasing = event.ctrlKey && (event.key === "Backspace" || event.key === "Delete");
        if (!event.isTrusted || event.altKey || event.metaKey || (!isErasing && !(event.key in MOVES))) return;
        const target = event.composedPath()[0];
        if (isField(target)) inField(event, target);
        else if (target instanceof HTMLElement && target.isContentEditable) {
            const selection = getSelection();
            if (selection) inRichText(event, selection);
        }
    },
    true,
);
