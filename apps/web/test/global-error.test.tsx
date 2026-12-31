// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import GlobalError from "../src/app/global-error";

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("../src/app/lib/telemetry", () => ({ telemetry: { captureException } }));

const error = Object.assign(new Error("render failed"), { digest: "digest-1" });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("carries its own look, because the app's stylesheet may be gone with it", () => {
  const page = renderToStaticMarkup(<GlobalError error={error} />);
  expect(page).toMatch(/^<html/);
  expect(page).not.toContain("class=");
  expect(page).toContain("background:#0a0a0b");
  expect(page).toContain("Something went wrong");
  expect(page).toContain('name="viewport"');
});

it("moves focus to what happened, reports it, and offers Reload and Home", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  const root = createRoot(document as unknown as HTMLElement);
  await act(async () => root.render(<GlobalError error={error} />));

  expect(document.activeElement).toBe(document.querySelector("h1"));
  expect(captureException).toHaveBeenCalledExactlyOnceWith(error, {
    source: "react_error_boundary",
    boundary: "root",
    digest: "digest-1",
  });
  expect(document.querySelector("a")?.getAttribute("href")).toBe("/");
  await act(async () => document.querySelector("button")?.click());
  expect(reload).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
});
