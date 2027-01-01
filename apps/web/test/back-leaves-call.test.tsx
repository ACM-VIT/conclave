// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBackLeavesCall } from "../src/app/hooks/useBackLeavesCall";

const ROOM = "/abc-mnop-xyz?clientId=conclave";
const onLeave = vi.fn();
let root: Root;

function Call({ isInCall, hasEnded = false }: { isInCall: boolean; hasEnded?: boolean }) {
  useBackLeavesCall({ isInCall, hasEnded, onLeave });
  return null;
}

const render = (props: Parameters<typeof Call>[0]) =>
  act(async () => root.render(<Call {...props} />));
const arriveAt = (state: unknown) =>
  act(async () => window.dispatchEvent(new PopStateEvent("popstate", { state })));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", ROOM);
  onLeave.mockClear();
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("gives Back a step inside the meeting page, and that step leaves the call", async () => {
  const before = window.history.length;
  await render({ isInCall: false });
  expect(window.history.length).toBe(before);

  await render({ isInCall: true });
  expect(window.history.length).toBe(before + 1);
  expect(window.location.pathname + window.location.search).toBe(ROOM);
  await arriveAt(null);
  expect(onLeave).toHaveBeenCalledOnce();
});

it("does not add a step each time the call is joined again on the same page", async () => {
  await render({ isInCall: true });
  const during = window.history.length;
  await render({ isInCall: false });
  await render({ isInCall: true });
  expect(window.history.length).toBe(during);
});

it("opens the page Back lands on once the call is over", async () => {
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  await render({ isInCall: false, hasEnded: true });
  await arriveAt(null);
  expect(reload).toHaveBeenCalledOnce();
  expect(onLeave).not.toHaveBeenCalled();
});
