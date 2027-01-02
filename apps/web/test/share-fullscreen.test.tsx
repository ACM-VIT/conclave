// @vitest-environment happy-dom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useShareFullscreen, type ShareFullscreen } from "../src/app/hooks/useShareFullscreen";

const LONG_AFTER_THE_LAST_MOVE_MS = 20_000;

const controls = createRef<HTMLDivElement>();
let host: HTMLDivElement;
let root: Root;
let share: ShareFullscreen;

function Call() {
  share = useShareFullscreen(true, controls);
  return (
    <>
      <div ref={share.headerRef}>
        <button type="button">Exit full screen</button>
      </div>
      <div ref={controls}>
        <button type="button">More options</button>
      </div>
      <div inert>
        <div role="dialog" aria-modal="true">A closed sheet</div>
      </div>
    </>
  );
}

const button = (name: string) =>
  [...host.querySelectorAll("button")].find(({ textContent }) => textContent === name)!;
const wait = () => act(() => void vi.advanceTimersByTime(LONG_AFTER_THE_LAST_MOVE_MS));
const pressEscape = (target: Element = document.body) =>
  act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  document.documentElement.requestFullscreen = () => Promise.reject(new Error("not allowed"));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<Call />));
  act(() => share.toggle());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  ["the way back has keyboard focus", "Exit full screen", (used: HTMLElement) => used.focus(), (used: HTMLElement) => used.blur()],
  ["a control has keyboard focus", "More options", (used: HTMLElement) => used.focus(), (used: HTMLElement) => used.blur()],
  [
    "a menu is open",
    "More options",
    (used: HTMLElement) => used.setAttribute("aria-expanded", "true"),
    (used: HTMLElement) => used.setAttribute("aria-expanded", "false"),
  ],
  [
    "the pointer rests on the way back",
    "Exit full screen",
    (used: HTMLElement) => void (used.parentElement!.matches = (selector: string) => selector === ":hover"),
    (used: HTMLElement) => void (used.parentElement!.matches = () => false),
  ],
])("keeps the bars while %s", (_, name, use, stopUsing) => {
  use(button(name));
  wait();
  expect(share.isChromeHidden).toBe(false);

  stopUsing(button(name));
  wait();
  expect(share.isChromeHidden).toBe(true);
});

it("keeps the bars while a dialog is open, and lets Escape close the dialog first", () => {
  const dialog = host.appendChild(document.createElement("div"));
  dialog.setAttribute("aria-modal", "true");
  window.addEventListener("keydown", () => dialog.remove(), { once: true });
  wait();
  expect(share.isChromeHidden).toBe(false);

  pressEscape();
  expect(dialog.isConnected).toBe(false);
  expect(share.isOpen).toBe(true);

  pressEscape();
  expect(share.isOpen).toBe(false);
});

it("leaves Escape to a panel that used it", () => {
  const panel = host.appendChild(document.createElement("aside"));
  panel.addEventListener("keydown", (event) => event.preventDefault());
  pressEscape(panel);
  expect(share.isOpen).toBe(true);
});
