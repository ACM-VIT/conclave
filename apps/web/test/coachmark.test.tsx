// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Coachmark from "../src/app/components/Coachmark";

const TIP_WIDTH = 240;
const observed = new Map<Element, () => void>();
let root: Root;
let container: HTMLDivElement;
let windowWidth: number;
let button: { left: number; right: number };
let group: { left: number; right: number };

const span = ({ left, right }: { left: number; right: number }) =>
  ({ left, right, width: right - left }) as DOMRect;

class ObserverStub {
  constructor(private readonly onResize: () => void) {}
  observe(element: Element) {
    observed.set(element, this.onResize);
  }
  disconnect() {
    observed.clear();
  }
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", ObserverStub);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.dataset.part === "button") return span(button);
    return span(group);
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(TIP_WIDTH);
  Object.defineProperty(HTMLElement.prototype, "offsetParent", {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[data-part="group"]');
    },
  });
  vi.spyOn(document.documentElement, "clientWidth", "get").mockImplementation(() => windowWidth);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Tip() {
  const anchorRef = useRef<HTMLButtonElement>(null);
  return (
    <div data-part="group">
      <button ref={anchorRef} type="button" data-part="button" />
      <Coachmark anchorRef={anchorRef} title="Games are here!" onDismiss={() => {}} />
    </div>
  );
}

const onScreen = () => {
  const tip = container.querySelector<HTMLElement>('[role="status"]')!;
  const left = group.left + parseFloat(tip.style.left);
  const arrow = left + parseFloat((tip.lastElementChild as HTMLElement).style.left);
  return { left, right: left + TIP_WIDTH, arrow };
};

describe("Coachmark placement", () => {
  it.each([
    ["the right edge of the window", 1440, { left: 1356, right: 1396 }, { left: 1262, right: 1440 }],
    ["the left edge of the window", 390, { left: 12, right: 52 }, { left: 0, right: 390 }],
    ["neither edge", 1440, { left: 700, right: 740 }, { left: 600, right: 800 }],
  ])("stays inside and points at its button near %s", async (_edge, width, buttonSpan, groupSpan) => {
    windowWidth = width;
    button = buttonSpan;
    group = groupSpan;
    await act(async () => root.render(<Tip />));
    const { left, right, arrow } = onScreen();
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width);
    expect(arrow).toBe((buttonSpan.left + buttonSpan.right) / 2);
  });

  it("moves back inside when the window gets narrower", async () => {
    windowWidth = 1440;
    button = { left: 1356, right: 1396 };
    group = { left: 1262, right: 1440 };
    await act(async () => root.render(<Tip />));
    windowWidth = 1024;
    button = { left: 940, right: 980 };
    group = { left: 846, right: 1024 };
    await act(async () => window.dispatchEvent(new Event("resize")));
    expect(onScreen().right).toBeLessThanOrEqual(1024);
    expect(onScreen().arrow).toBe(960);
  });

  it.each(["button", "group"])("follows its button when only the %s changes size", async (part) => {
    windowWidth = 1440;
    button = { left: 1300, right: 1340 };
    group = { left: 1206, right: 1384 };
    await act(async () => root.render(<Tip />));
    button = { left: 1356, right: 1436 };
    group = { left: 1206, right: 1440 };
    await act(async () => observed.get(container.querySelector(`[data-part="${part}"]`)!)?.());
    expect(onScreen().right).toBeLessThanOrEqual(1440);
    expect(onScreen().arrow).toBe(1396);
  });

  it("stays inside a container wide enough to hold it", async () => {
    windowWidth = 1440;
    group = { left: 1093, right: 1427 };
    button = { left: 1130, right: 1162 };
    await act(async () => root.render(<Tip />));
    expect(onScreen().left).toBeGreaterThanOrEqual(1093);
    expect(onScreen().arrow).toBe(1146);
  });
});
