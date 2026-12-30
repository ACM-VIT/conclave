// @vitest-environment happy-dom
import type { SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import { Avatar } from "@conclave/ui-tokens/web";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SharedBrowserCursors from "../src/app/components/SharedBrowserCursors";
import { placeTag } from "../src/app/lib/shared-browser/cursor-layer";
import type { CursorListener, SharedBrowserLink } from "../src/app/lib/shared-browser/page-link";

const PAGE = { width: 1600, height: 800 };
const OWNERS = [
  { key: 1, userId: "maya" },
  { key: 2, userId: "sam" },
  { key: 3, userId: "you" },
];

let container: HTMLDivElement;
let root: Root;
let server: CursorListener;
let resize: () => void;
let stage: { width: number; height: number };
let names: Record<string, string>;
let nameOf: ReturnType<typeof vi.fn<(userId: string) => string>>;
let pressed: string[];

const link = {
  watchCursors: (listener: CursorListener) => {
    server = listener;
    return () => undefined;
  },
} as SharedBrowserLink;

const render = (pageSize: SharedBrowserPageSize | null = PAGE) =>
  act(() => root.render(<SharedBrowserCursors link={link} pageSize={pageSize} youId="you" nameOf={nameOf} />));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(notify: () => void) {
        resize = notify;
      }
      observe() {}
      disconnect() {}
    },
  );
  stage = { width: 800, height: 500 };
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => stage.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => stage.height);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(60);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(20);
  pressed = [];
  Object.assign(Element.prototype, {
    animate(this: Element) {
      pressed.push(this.parentElement?.textContent ?? "");
    },
  });
  names = { maya: "Maya", sam: "Sam Rivera", you: "Lin" };
  nameOf = vi.fn((userId: string) => names[userId]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const cursor = (name: string) => {
  const found = [...container.querySelectorAll<HTMLElement>("[data-cursor]")].find(
    ({ textContent }) => textContent === name,
  );
  if (!found) throw new Error(`${name} has no cursor`);
  return found;
};
const isShown = (name: string) => cursor(name).hasAttribute("data-shown");
const spotOf = (element: Element) =>
  (element as HTMLElement).style.transform.match(/-?\d+/g)?.map(Number) ?? [];
const glide = (name: string) => Number.parseInt(cursor(name).style.getPropertyValue("--glide"), 10);
const meet = () => {
  render();
  act(() => server.onOwners(OWNERS));
};

describe("other people's cursors", () => {
  it("are drawn by name on the spot of the page they point at, and yours is not", () => {
    meet();
    server.onCursors([[1, 400, 200, 0, 0], [3, 10, 10, 0, 0]]);
    expect(spotOf(cursor("Maya"))).toEqual([200, 150]);
    expect(isShown("Maya")).toBe(true);
    expect(isShown("Sam Rivera")).toBe(false);
    expect(container.textContent).not.toContain("Lin");
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });

  it("have the colour of the owner's avatar", () => {
    meet();
    const colors = ["maya", "sam"].map(
      (id) => cursor(names[id]).querySelector<HTMLElement>("div")!.style.backgroundColor,
    );
    act(() =>
      root.render(
        <>
          <Avatar name="Maya" id="maya" />
          <Avatar name="Sam Rivera" id="sam" />
        </>,
      ),
    );
    const avatars = [...container.querySelectorAll<HTMLElement>("[role=img]")];
    expect(avatars.map(({ style }) => style.backgroundColor)).toEqual(colors);
    expect(new Set(colors).size).toBe(2);
  });

  it("show up even when the cursor is told before its name is on the screen", () => {
    render();
    act(() => {
      server.onOwners(OWNERS);
      server.onCursors([[2, 800, 400, 0, 0]]);
    });
    expect(isShown("Sam Rivera")).toBe(true);
    expect(spotOf(cursor("Sam Rivera"))).toEqual([400, 250]);
  });

  it("appear in place, then glide, without going through React", () => {
    meet();
    nameOf.mockClear();
    server.onCursors([[1, 0, 0, 0, 0]]);
    expect(glide("Maya")).toBe(0);
    for (let step = 1; step <= 40; step += 1) {
      vi.advanceTimersByTime(50);
      server.onCursors([[1, step * 10, 0, 0, 0]]);
    }
    expect(glide("Maya")).toBeGreaterThanOrEqual(50);
    expect(glide("Maya")).toBeLessThan(100);
    expect(spotOf(cursor("Maya"))).toEqual([200, 50]);
    expect(nameOf).not.toHaveBeenCalled();
  });

  it("glide longer when the server sends less often", () => {
    meet();
    for (let step = 0; step <= 20; step += 1) {
      server.onCursors([[1, step * 10, 0, 0, 0]]);
      vi.advanceTimersByTime(200);
    }
    expect(glide("Maya")).toBeGreaterThan(200);
  });

  it("go when the server no longer names them, and come back without crossing the page", () => {
    meet();
    server.onCursors([[1, 0, 0, 0, 0]]);
    vi.advanceTimersByTime(50);
    server.onCursors([]);
    expect(isShown("Maya")).toBe(false);
    vi.advanceTimersByTime(50);
    server.onCursors([[1, 1_000, 700, 0, 0]]);
    expect(isShown("Maya")).toBe(true);
    expect(glide("Maya")).toBe(0);
  });

  it("press once for each press", () => {
    meet();
    server.onCursors([[1, 5, 5, 1, 0], [2, 5, 5, 0, 0]]);
    expect(pressed).toEqual(["Maya"]);
    server.onCursors([[1, 6, 5, 1, 0], [2, 5, 5, 0, 0]]);
    resize();
    expect(pressed).toEqual(["Maya"]);
    server.onCursors([[1, 6, 5, 2, 0], [2, 5, 5, 1, 0]]);
    expect(pressed).toEqual(["Maya", "Maya", "Sam Rivera"]);
  });

  it("say when someone types", () => {
    meet();
    server.onCursors([[1, 5, 5, 0, 1], [2, 900, 5, 0, 0]]);
    expect(cursor("Maya").hasAttribute("data-typing")).toBe(true);
    expect(cursor("Sam Rivera").hasAttribute("data-typing")).toBe(false);
    server.onCursors([[1, 5, 5, 0, 0]]);
    expect(cursor("Maya").hasAttribute("data-typing")).toBe(false);
  });

  it("keep to the same spot of the page when the stage or the page changes size", () => {
    meet();
    server.onCursors([[1, 1_600, 800, 0, 0]]);
    expect(spotOf(cursor("Maya"))).toEqual([800, 450]);
    stage = { width: 400, height: 200 };
    resize();
    expect(spotOf(cursor("Maya"))).toEqual([400, 200]);
    expect(glide("Maya")).toBe(0);
    render({ width: 1_600, height: 1_600 });
    expect(spotOf(cursor("Maya"))).toEqual([300, 100]);
  });

  it("take a new name", () => {
    meet();
    names.maya = "Maya Lopez";
    nameOf = vi.fn((userId: string) => names[userId]);
    render();
    expect(cursor("Maya Lopez")).toBeTruthy();
  });
});

describe("a name tag", () => {
  const page = { left: 20, top: 10, width: 300, height: 200 };
  const tag = { width: 80, height: 20 };
  const inside = (spot: ReturnType<typeof placeTag>) =>
    spot.left >= page.left &&
    spot.top >= page.top &&
    spot.left + spot.width <= page.left + page.width &&
    spot.top + spot.height <= page.top + page.height;

  it.each([
    ["top left", { x: 20, y: 10 }],
    ["top right", { x: 320, y: 10 }],
    ["bottom left", { x: 20, y: 210 }],
    ["bottom right", { x: 320, y: 210 }],
  ])("stays inside the page at the %s", (_corner, tip) => {
    expect(inside(placeTag(tip, tag, page, []))).toBe(true);
  });

  it.each([
    ["the middle", { x: 150, y: 100 }],
    ["the bottom right corner", { x: 320, y: 210 }],
  ])("does not cover another one when four people point at %s", (_place, tip) => {
    const placed: ReturnType<typeof placeTag>[] = [];
    for (let person = 0; person < 4; person += 1) placed.push(placeTag(tip, tag, page, placed));
    expect(placed.every(inside)).toBe(true);
    expect(new Set(placed.map(({ top }) => Math.round(top / 20))).size).toBe(4);
    for (const [index, spot] of placed.entries()) {
      for (const other of placed.slice(index + 1)) expect(Math.abs(spot.top - other.top)).toBeGreaterThanOrEqual(20);
    }
  });
});
