import type { StickyElement } from "../../core/model/types";

export const BOARD_FONT_STACK = 'Virgil, "Segoe Print", "Comic Sans MS", "Marker Felt", cursive';
export const STICKY_TEXT_INSET = 8;
export const STICKY_LINE_HEIGHT = 1.25;

const FONT_SAMPLE = "The quick brown fox";
const ROUGH_LETTER_WIDTH = 0.62;
const MAX_REMEMBERED_NOTES = 400;
const PIECES =
  /\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}][、。，．！？」』）]*|[^\s\-\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+-*|-+/gu;

type StickyText = Pick<StickyElement, "text" | "fontSize" | "width" | "height">;
type MeasureContext = Pick<CanvasRenderingContext2D, "font" | "measureText">;

const wrappedNotes = new Map<string, string[]>();
let offscreenContext: MeasureContext | null | undefined;

const getOffscreenContext = (): MeasureContext | null => {
  if (offscreenContext === undefined) {
    offscreenContext = document.createElement("canvas").getContext("2d");
  }
  return offscreenContext;
};

const splitLetters = (text: string): string[] =>
  typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment)
    : Array.from(text);

const wrapParagraph = (paragraph: string, fits: (line: string) => boolean): string[] => {
  const lines: string[] = [];
  let line = "";
  for (const piece of paragraph.match(PIECES) ?? []) {
    if (fits(line + piece)) {
      line += piece;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const letter of fits(piece) ? [piece] : splitLetters(piece)) {
      if (line && !fits(line + letter)) {
        lines.push(line);
        line = "";
      }
      line += letter;
    }
  }
  return [...lines, line];
};

export const wrapStickyText = (note: StickyText, context: MeasureContext | null = getOffscreenContext()): string[] => {
  const maxWidth = Math.max(0, note.width - STICKY_TEXT_INSET * 2);
  if (context) context.font = `${note.fontSize}px ${BOARD_FONT_STACK}`;
  const measure = (text: string) =>
    context ? context.measureText(text).width : text.length * note.fontSize * ROUGH_LETTER_WIDTH;
  const key = [note.fontSize, maxWidth, measure(FONT_SAMPLE), note.text].join("|");
  const known = wrappedNotes.get(key);
  if (known) return known;
  const lines = note.text
    .split("\n")
    .flatMap((paragraph) => wrapParagraph(paragraph, (line) => measure(line.trimEnd()) <= maxWidth));
  if (wrappedNotes.size >= MAX_REMEMBERED_NOTES) wrappedNotes.clear();
  wrappedNotes.set(key, lines);
  return lines;
};

const getStickyTextHeight = (note: StickyText): number =>
  wrapStickyText(note).length * note.fontSize * STICKY_LINE_HEIGHT;

export const getMaxStickyScroll = (note: StickyText): number =>
  Math.max(0, Math.ceil(getStickyTextHeight(note) - Math.max(0, note.height - STICKY_TEXT_INSET * 2)));

export const growStickyToText = <T extends StickyText>(note: T): T => ({
  ...note,
  height: Math.max(note.height, Math.ceil(getStickyTextHeight(note)) + STICKY_TEXT_INSET * 2),
});
