import type { SharedBrowserAction, SharedBrowserInput } from "@conclave/meeting-core/shared-browser";

export const ALT = 1;
export const CONTROL = 2;
export const SHIFT = 8;

export type KeyPress = Pick<
  KeyboardEvent,
  "key" | "code" | "keyCode" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
> & { isAltGraph: boolean };

export type KeyInput = Extract<SharedBrowserInput, { type: "key" }>;

export type KeyPlan =
  | { type: "browser" }
  | { type: "press"; input: KeyInput; isChord: boolean }
  | { type: "text"; text: string }
  | { type: "selectAll" }
  | { type: "copy"; isCut: boolean }
  | { type: "control"; action: SharedBrowserAction };

const EDITING_KEYS = new Set([
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "Backspace",
  "Delete",
  "End",
  "Enter",
  "Escape",
  "Home",
  "Insert",
  "PageDown",
  "PageUp",
  "Tab",
]);

const LINE_AND_PAGE_ENDS: Record<string, { key: string; keyCode: number; isWholePage: boolean }> = {
  ArrowLeft: { key: "Home", keyCode: 36, isWholePage: false },
  ArrowRight: { key: "End", keyCode: 35, isWholePage: false },
  ArrowUp: { key: "Home", keyCode: 36, isWholePage: true },
  ArrowDown: { key: "End", keyCode: 35, isWholePage: true },
};

const BROWSER: KeyPlan = { type: "browser" };

export const keyInput = (key: string, keyCode: number, modifiers = 0, code = key): KeyInput => ({
  type: "key",
  action: "down",
  key,
  code,
  keyCode,
  text: key === "Enter" ? "\r" : key.length === 1 && (modifiers & CONTROL) === 0 ? key : "",
  modifiers,
});

const chordPlan = ({ key, code, keyCode, shiftKey }: KeyPress, isMac: boolean): KeyPlan => {
  const letter = key.toLowerCase();
  if (shiftKey && letter !== "z") return BROWSER;
  switch (letter) {
    case "a":
      return { type: "selectAll" };
    case "c":
      return { type: "copy", isCut: false };
    case "x":
      return { type: "copy", isCut: true };
    case "r":
      return { type: "control", action: "reload" };
    case "[":
    case "]":
      if (!isMac) return BROWSER;
      return { type: "control", action: letter === "[" ? "back" : "forward" };
    case "y":
    case "z":
      return {
        type: "press",
        input: keyInput(letter, keyCode, CONTROL | (shiftKey ? SHIFT : 0), code),
        isChord: true,
      };
    default:
      return BROWSER;
  }
};

const editingPlan = (press: KeyPress, isMac: boolean): KeyPlan => {
  const { key, code, keyCode } = press;
  const shift = press.shiftKey ? SHIFT : 0;
  const end = isMac && press.metaKey ? LINE_AND_PAGE_ENDS[key] : undefined;
  if (end) {
    return {
      type: "press",
      input: keyInput(end.key, end.keyCode, shift | (end.isWholePage ? CONTROL : 0)),
      isChord: true,
    };
  }
  if (isMac && press.metaKey && key === "Backspace") {
    return { type: "press", input: keyInput(key, keyCode, CONTROL | SHIFT, code), isChord: true };
  }
  if (press.metaKey) return BROWSER;
  if (!isMac && press.altKey) {
    if (key === "ArrowLeft") return { type: "control", action: "back" };
    if (key === "ArrowRight") return { type: "control", action: "forward" };
    return BROWSER;
  }
  if (key === "Tab" && (press.ctrlKey || press.altKey)) return BROWSER;
  const word = isMac ? press.altKey : press.ctrlKey;
  return {
    type: "press",
    input: keyInput(key, keyCode, shift | (word ? CONTROL : 0), code),
    isChord: false,
  };
};

export const planKey = (press: KeyPress, isMac: boolean): KeyPlan => {
  const { key } = press;
  if (key === "F5") return { type: "control", action: "reload" };
  if (EDITING_KEYS.has(key)) return editingPlan(press, isMac);
  if (key.length !== 1) return BROWSER;
  if (press.isAltGraph) return { type: "text", text: key };
  if (isMac ? press.metaKey : press.ctrlKey) return chordPlan(press, isMac);
  if (press.ctrlKey || press.metaKey) return BROWSER;
  if (press.altKey) return isMac ? { type: "text", text: key } : BROWSER;
  return {
    type: "press",
    input: keyInput(key, press.keyCode, press.shiftKey ? SHIFT : 0, press.code),
    isChord: false,
  };
};

export const releaseOf = (input: KeyInput): KeyInput => ({ ...input, action: "up", text: "" });
