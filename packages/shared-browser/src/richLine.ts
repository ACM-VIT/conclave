type Spot = { node: Node; offset: number };

export type Run = { text: string; source: Node; style: CSSStyleDeclaration; width?: number };

export type RichLine = { text: string; runs: Run[]; spots: Spot[]; at: number };

const OBJECT = "\ufffc";
const SPACE = /[ \t\r\n]/;

const isInline = (display: string): boolean => display === "inline" || display === "contents";

export const blockAround = (node: Node): HTMLElement | null => {
    let block = node instanceof HTMLElement ? node : node.parentElement;
    while (block?.parentElement && isInline(getComputedStyle(block).display)) block = block.parentElement;
    return block;
};

export const spotAt = ({ spots }: RichLine, index: number, editor: HTMLElement): Spot | null => {
    if (index < spots.length && editor.contains(spots[index].node)) return spots[index];
    const before = index > 0 ? spots[index - 1] : undefined;
    return before && editor.contains(before.node) ? { node: before.node, offset: before.offset + 1 } : null;
};

export const richLineAt = (block: HTMLElement, focus: Spot): RichLine | null => {
    const empty = (): RichLine => ({ text: "", runs: [], spots: [], at: -1 });
    let line = empty();
    let endsInSpace = false;

    const isAfterTheLine = (): boolean => {
        if (line.at >= 0) return true;
        line = empty();
        endsInSpace = false;
        return false;
    };
    const notice = (node: Node, offset: number) => {
        if (line.at < 0 && node === focus.node && offset === focus.offset) line.at = line.text.length;
    };
    const add = (text: string, spot: Spot, source: Node, style: CSSStyleDeclaration, width?: number) => {
        const run = line.runs[line.runs.length - 1];
        if (run?.source === source) run.text += text;
        else line.runs.push({ text, source, style, width });
        line.text += text;
        line.spots.push(spot);
    };

    const readText = (node: Text, style: CSSStyleDeclaration): boolean => {
        const keepsSpaces = ["pre", "pre-wrap", "break-spaces"].includes(style.whiteSpace);
        const keepsBreaks = keepsSpaces || style.whiteSpace === "pre-line";
        for (let offset = 0; offset < node.length; offset += 1) {
            const letter = node.data[offset];
            notice(node, offset);
            if (letter === "\n" && keepsBreaks) {
                if (isAfterTheLine()) return true;
                continue;
            }
            const isSpace = !keepsSpaces && SPACE.test(letter);
            if (!isSpace || (line.text && !endsInSpace)) add(isSpace ? " " : letter, { node, offset }, node, style);
            endsInSpace = isSpace;
        }
        notice(node, node.length);
        return false;
    };

    const readInside = (parent: Element): boolean => {
        const style = getComputedStyle(parent);
        for (const [offset, child] of [...parent.childNodes].entries()) {
            notice(parent, offset);
            if (child instanceof Text && readText(child, style)) return true;
            if (!(child instanceof Element)) continue;
            const { display } = getComputedStyle(child);
            if (display === "none") continue;
            const { width } = child.getBoundingClientRect();
            const isLocked = child instanceof HTMLElement && child.contentEditable === "false";
            const isObject = display.startsWith("inline-") || (isInline(display) && (isLocked || (!child.textContent && width > 0)));
            if (child instanceof HTMLBRElement || (!isObject && !isInline(display))) {
                if (isAfterTheLine()) return true;
            } else if (isObject) {
                add(OBJECT, { node: parent, offset }, child, style, width);
                endsInSpace = false;
            } else if (readInside(child)) return true;
        }
        notice(parent, parent.childNodes.length);
        return false;
    };

    readInside(block);
    if (line.at < 0 || line.spots.length === 0) return null;
    return line;
};
