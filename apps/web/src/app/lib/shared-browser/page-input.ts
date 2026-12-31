import {
  SHARED_BROWSER_MAX_TEXT_LENGTH,
  type SharedBrowserAction,
  type SharedBrowserInput,
  type SharedBrowserPageSize,
} from "@conclave/meeting-core/shared-browser";
import { InputLine } from "./input-line";
import { MouseInput } from "./mouse-input";
import { fitPage, isOnPage, pagePoint, type Point } from "./page-geometry";
import { keyInput, planKey, releaseOf, type KeyInput } from "./page-keys";

export type PageInputOptions = {
  surface: HTMLElement;
  keyboard: HTMLTextAreaElement;
  isMac: boolean;
  pageSize: () => SharedBrowserPageSize | null;
  send: (inputs: SharedBrowserInput[]) => void;
  control: (action: SharedBrowserAction) => void;
  copy: () => Promise<string>;
  writeClipboard: (text: Promise<string>) => Promise<void>;
};

const TAP_DISTANCE = 10;
const LINE_HEIGHT = 40;
const KEPT_CHARACTER = " ";

const distance = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y);

const clientPoint = ({ clientX, clientY }: MouseEvent): Point => ({ x: clientX, y: clientY });

export const attachPageInput = ({
  surface,
  keyboard,
  isMac,
  pageSize,
  send,
  control,
  copy,
  writeClipboard,
}: PageInputOptions): (() => void) => {
  const line = new InputLine(send);
  const listeners = new AbortController();
  const heldKeys = new Map<string, KeyInput>();
  let isComposing = false;
  let touch: { id: number; start: Point; last: Point; isDrag: boolean } | null = null;

  const listen = <Name extends keyof HTMLElementEventMap>(
    element: HTMLElement,
    name: Name,
    handle: (event: HTMLElementEventMap[Name]) => void,
  ) => element.addEventListener(name, handle, { signal: listeners.signal, passive: false });

  const locate = (client: Point) => {
    const page = pageSize();
    if (!page) return null;
    const shown = fitPage(surface.getBoundingClientRect(), page);
    return { page, scale: shown.scale, isInside: isOnPage(client, shown), point: pagePoint(client, shown, page) };
  };

  const mouse = new MouseInput(
    line,
    (event) => locate(clientPoint(event)),
    (event) => (isMac ? event.metaKey : event.ctrlKey),
  );

  const press = (input: KeyInput) => line.push(input, releaseOf(input));

  const wheel = (event: MouseEvent, delta: Point) => {
    const place = locate(clientPoint(event));
    if (!place?.isInside) return;
    line.push({
      type: "wheel",
      ...place.point,
      deltaX: delta.x / place.scale,
      deltaY: delta.y / place.scale,
      modifiers: mouse.modifiersOf(event),
    });
  };

  const releaseKeys = () => {
    line.push(...[...heldKeys.values()].map(releaseOf));
    heldKeys.clear();
  };

  const type = (text: string) => {
    for (let start = 0; start < text.length; start += SHARED_BROWSER_MAX_TEXT_LENGTH) {
      line.push({ type: "text", text: text.slice(start, start + SHARED_BROWSER_MAX_TEXT_LENGTH) });
    }
  };

  const takeTyped = () => {
    const typed = keyboard.value;
    if (typed === KEPT_CHARACTER) return;
    keyboard.value = KEPT_CHARACTER;
    keyboard.setSelectionRange(1, 1);
    if (typed === "") press(keyInput("Backspace", 8));
    else type(typed.startsWith(KEPT_CHARACTER) ? typed.slice(1) : typed);
  };

  const copySelection = async (isCut: boolean) => {
    try {
      const text = copy();
      await writeClipboard(text);
      if (isCut) line.push({ type: "cut", text: await text });
    } catch {
      return;
    }
  };

  listen(surface, "pointerdown", (event) => {
    const client = clientPoint(event);
    const place = locate(client);
    if (!place?.isInside) return;
    if (event.pointerType === "touch") {
      touch ??= { id: event.pointerId, start: client, last: client, isDrag: false };
      return;
    }
    event.preventDefault();
    if (!mouse.press(event)) return;
    surface.setPointerCapture(event.pointerId);
    keyboard.focus({ preventScroll: true });
  });

  listen(surface, "pointermove", (event) => {
    if (event.pointerType !== "touch") {
      mouse.move(event);
      return;
    }
    if (touch?.id !== event.pointerId) return;
    const client = clientPoint(event);
    touch.isDrag ||= distance(touch.start, client) > TAP_DISTANCE;
    if (!touch.isDrag) return;
    wheel(event, { x: touch.last.x - client.x, y: touch.last.y - client.y });
    touch.last = client;
  });

  listen(surface, "pointerup", (event) => {
    if (event.pointerType !== "touch") {
      mouse.lift(event);
      return;
    }
    if (touch?.id !== event.pointerId) return;
    const place = touch.isDrag ? null : locate(touch.start);
    touch = null;
    if (!place) return;
    const tap = { ...place.point, button: "left" as const, clickCount: 1, modifiers: 0 };
    line.push(
      { type: "move", ...place.point, buttons: 0, modifiers: 0 },
      { type: "down", ...tap, buttons: 1 },
      { type: "up", ...tap, buttons: 0 },
    );
  });

  listen(surface, "pointerleave", (event) => {
    if (event.pointerType !== "touch") mouse.leave();
  });
  listen(surface, "pointercancel", () => {
    touch = null;
    mouse.release();
  });
  listen(surface, "contextmenu", (event) => event.preventDefault());

  listen(surface, "wheel", (event) => {
    if (event.ctrlKey) return;
    event.preventDefault();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? LINE_HEIGHT
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? surface.clientHeight
          : 1;
    wheel(event, { x: event.deltaX * unit, y: event.deltaY * unit });
  });

  listen(keyboard, "keydown", (event) => {
    event.stopPropagation();
    if (event.isComposing) return;
    const plan = planKey(
      {
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        isAltGraph: event.getModifierState("AltGraph"),
      },
      isMac,
    );
    if (plan.type === "browser") return;
    event.preventDefault();
    switch (plan.type) {
      case "press":
        if (plan.isChord || event.key === "Escape") press(plan.input);
        else {
          heldKeys.set(event.code, plan.input);
          line.push(plan.input);
        }
        if (event.key === "Escape") keyboard.blur();
        return;
      case "text":
        type(plan.text);
        return;
      case "selectAll":
        line.push({ type: "selectAll" });
        return;
      case "copy":
        void copySelection(plan.isCut);
        return;
      case "control":
        if (!event.repeat) control(plan.action);
    }
  });

  listen(keyboard, "keyup", (event) => {
    event.stopPropagation();
    const held = heldKeys.get(event.code);
    if (!held) return;
    heldKeys.delete(event.code);
    line.push(releaseOf(held));
  });

  listen(keyboard, "input", () => {
    if (!isComposing) takeTyped();
  });
  listen(keyboard, "compositionstart", () => {
    isComposing = true;
  });
  listen(keyboard, "compositionend", () => {
    isComposing = false;
    takeTyped();
  });
  listen(keyboard, "paste", (event) => {
    event.preventDefault();
    type(event.clipboardData?.getData("text/plain") ?? "");
  });
  listen(keyboard, "blur", () => {
    releaseKeys();
    mouse.release();
  });

  keyboard.value = KEPT_CHARACTER;

  return () => {
    releaseKeys();
    mouse.close();
    listeners.abort();
    line.close();
  };
};
