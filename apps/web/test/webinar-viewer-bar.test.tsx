// @vitest-environment happy-dom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebinarViewerBar from "../src/app/components/WebinarViewer";

let container: HTMLDivElement;
let root: Root;
let fullscreenElement: Element | null;

const show = (isQaOpen = false) =>
  act(() =>
    root.render(
      <WebinarViewerBar
        attendeeCount={3}
        hasLiveStage
        qaEnabled
        isQaOpen={isQaOpen}
        unseenQaCount={0}
        onToggleQa={() => undefined}
        isHandRaised={false}
        viewRef={createRef()}
        onLeave={() => undefined}
      />,
    ),
  );
const setFullscreen = (element: Element | null) =>
  act(() => {
    fullscreenElement = element;
    document.dispatchEvent(new Event("fullscreenchange"));
  });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const isHidden = () =>
  container.querySelector("[data-webinar-bar]")!.classList.contains("opacity-0");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fullscreenElement = null;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => fullscreenElement,
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Reflect.deleteProperty(document, "fullscreenElement");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the bar a webinar viewer sees", () => {
  it("stays on screen in a window", async () => {
    await show();
    await wait(60_000);
    expect(isHidden()).toBe(false);
  });

  it("gets out of the way in full screen until the viewer moves", async () => {
    await show();
    await setFullscreen(container);
    await wait(10_000);
    expect(isHidden()).toBe(true);
    act(() => void window.dispatchEvent(new Event("pointermove")));
    expect(isHidden()).toBe(false);
    await wait(10_000);
    expect(isHidden()).toBe(true);
    await setFullscreen(null);
    expect(isHidden()).toBe(false);
  });

  it("stays in full screen while questions are open", async () => {
    await show(true);
    await setFullscreen(container);
    await wait(10_000);
    expect(isHidden()).toBe(false);
  });

  it("tells screen readers whether the questions are open", async () => {
    const state = () => container.querySelector('[aria-label="Q&A"]')?.getAttribute("aria-pressed");
    await show();
    expect(state()).toBe("false");
    await show(true);
    expect(state()).toBe("true");
  });

  it("tells screen readers how many people are watching", async () => {
    await show();
    expect(container.querySelector(".sr-only")?.textContent).toBe("3 watching");
  });
});
