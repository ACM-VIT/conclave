// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PanelTabs from "../src/app/components/PanelTabs";

const TABS = [
  { id: "video", label: "Video" },
  { id: "audio", label: "Audio" },
  { id: "connection", label: "Connection" },
] as const;

let container: HTMLDivElement;
let root: Root;

function Harness() {
  const [active, setActive] = useState<(typeof TABS)[number]["id"]>("video");
  return <PanelTabs tabs={TABS} active={active} onChange={setActive} idPrefix="test" />;
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<Harness />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("moves between tabs with the keyboard and keeps one tab stop", async () => {
  container.querySelector<HTMLElement>('[role="tab"]')?.focus();

  for (const [key, label] of [
    ["ArrowRight", "Audio"],
    ["ArrowLeft", "Video"],
    ["ArrowLeft", "Connection"],
    ["ArrowRight", "Video"],
    ["End", "Connection"],
    ["Home", "Video"],
  ]) {
    await act(async () =>
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })),
    );
    expect(document.activeElement?.textContent).toBe(label);
    expect(container.querySelector('[aria-selected="true"]')?.textContent).toBe(label);
    expect(container.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
  }
});
