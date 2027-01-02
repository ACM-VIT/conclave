// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMeetLifecycle } from "../src/app/hooks/useMeetLifecycle";

let root: Root;
let isMicOn: boolean;
let kept: boolean | null;

function Call() {
  const abortControllerRef = useRef<AbortController | null>(null);
  useMeetLifecycle({
    cleanup: () => {
      isMicOn = false;
    },
    keepForReload: () => {
      kept = isMicOn;
    },
    abortControllerRef,
  });
  return null;
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  isMicOn = true;
  kept = null;
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Call />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it.each([
  ["a browser that announces the reload", ["beforeunload", "pagehide"]],
  ["a phone that only hides the page", ["pagehide"]],
])("keeps the microphone on through a reload in %s", (_browser, events) => {
  for (const event of events) window.dispatchEvent(new Event(event));
  expect(kept).toBe(true);
});
