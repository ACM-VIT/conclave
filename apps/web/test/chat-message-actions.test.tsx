// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ChatMessageActions from "../src/app/components/ChatMessageActions";

let root: Root;
let host: HTMLDivElement;
let hasHover: boolean;
const report = vi.fn();

const toolbarOf = (name: string) =>
  host.querySelector<HTMLElement>(`#${name} [aria-label="Report"]`)?.parentElement;
const isShown = (name: string) =>
  toolbarOf(name)?.classList.contains("pointer-events-auto") ?? false;
const tap = (target: Element | null | undefined) =>
  act(async () => {
    target?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    target?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  hasHover = false;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: query === "(hover: none)" && !hasHover }) as MediaQueryList,
  );
  report.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        {["first", "second"].map((name) => (
          <div key={name} id={name} className="group">
            <p>Message</p>
            <button type="button" data-picture="">
              Picture
            </button>
            <ChatMessageActions isOwn={false} reactions={[]} onReport={report} />
          </div>
        ))}
        <div role="dialog">Picture viewer</div>
      </>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows the actions of the message a person taps on a touchscreen", async () => {
  expect(isShown("first")).toBe(false);

  await tap(host.querySelector("#first p"));
  expect(isShown("first")).toBe(true);
  expect(isShown("second")).toBe(false);

  await tap(host.querySelector("#second p"));
  expect(isShown("first")).toBe(false);
  expect(isShown("second")).toBe(true);
});

it("hides the actions once a person picks one", async () => {
  await tap(host.querySelector("#first p"));
  await tap(host.querySelector('#first [aria-label="Report"]'));

  expect(report).toHaveBeenCalledOnce();
  expect(isShown("first")).toBe(false);
});

it("keeps the actions of a picture while its viewer opens and closes", async () => {
  await tap(host.querySelector("#first [data-picture]"));
  await tap(host.querySelector("[role=dialog]"));

  expect(isShown("first")).toBe(true);
});

it("leaves the actions to hover where there is a mouse", async () => {
  hasHover = true;
  await tap(host.querySelector("#first p"));

  expect(isShown("first")).toBe(false);
});
