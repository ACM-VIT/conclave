// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAndroidUpsell } from "../src/app/hooks/useAndroidUpsell";

let root: Root;
let container: HTMLDivElement;

function Call() {
  const { isShown, dismiss } = useAndroidUpsell();
  return (
    <>
      <p>The call</p>
      {isShown ? <button onClick={dismiss}>Not now</button> : null}
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 16)");
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the call on screen in a browser that refuses storage", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Access is denied for this document.", "SecurityError");
  });
  act(() => root.render(<Call />));
  expect(container.textContent).toBe("The callNot now");

  act(() => container.querySelector("button")!.click());
  expect(container.textContent).toBe("The call");
});
