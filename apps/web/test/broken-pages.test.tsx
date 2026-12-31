// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RouteError from "../src/app/error";
import NotFound from "../src/app/not-found";

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("../src/app/lib/telemetry", () => ({ telemetry: { captureException } }));

const error = Object.assign(new Error("render failed"), { digest: "digest-1" });

let root: Root;
let container: HTMLDivElement;

const render = (page: ReactNode) => act(async () => root.render(page));
const links = () =>
  Array.from(document.querySelectorAll("main a")).map((link) => [
    link.textContent,
    link.getAttribute("href"),
  ]);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  captureException.mockClear();
});

describe("a page that crashed", () => {
  it("moves focus to what happened, reports it, and offers Reload and Home", async () => {
    await render(<RouteError error={error} />);
    const heading = document.querySelector("h1");
    expect(heading?.textContent).toBe("Something went wrong");
    expect(document.activeElement).toBe(heading);
    expect(links()).toContainEqual(["Home", "/"]);
    expect(captureException).toHaveBeenCalledExactlyOnceWith(error, {
      source: "react_error_boundary",
      boundary: "route",
      digest: "digest-1",
    });
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    const button = Array.from(document.querySelectorAll("button")).find(
      ({ textContent }) => textContent === "Reload",
    );
    await act(async () => button?.click());
    expect(reload).toHaveBeenCalledOnce();
  });
});

it("a missing page says what to check and leads home", async () => {
  await render(<NotFound />);
  expect(document.querySelector("h1")?.textContent).toBe("Page not found");
  expect(container.textContent).toContain("Check the link and try again.");
  expect(links()).toContainEqual(["Home", "/"]);
});
