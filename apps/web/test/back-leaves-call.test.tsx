// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBackLeavesCall } from "../src/app/hooks/useBackLeavesCall";

const HOME = "/";
const ROOM = "/abc-mnop-xyz?clientId=conclave";
const onLeave = vi.fn();
let root: Root;
let openPage: ReturnType<typeof vi.spyOn>;

function Call({ isInCall }: { isInCall: boolean }) {
  useBackLeavesCall({ isInCall, onLeave });
  return null;
}

const show = (isInCall: boolean) => act(async () => root.render(<Call isInCall={isInCall} />));
const pressBack = () => act(async () => window.history.back());
const address = () => window.location.pathname + window.location.search;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.pushState(null, "", HOME);
  window.history.pushState(null, "", ROOM);
  openPage = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  onLeave.mockClear();
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("leaves the call on the first Back and the page on the next", async () => {
  await show(false);
  await show(true);
  await pressBack();
  expect(onLeave).toHaveBeenCalledOnce();
  expect(address()).toBe(ROOM);

  await show(false);
  expect(address()).toBe(ROOM);
  await pressBack();
  expect(address()).toBe(HOME);
  expect(openPage).toHaveBeenCalledOnce();
});

it("leaves the page on the first Back once the call has ended", async () => {
  await show(true);
  await show(false);
  expect(address()).toBe(ROOM);
  expect(openPage).not.toHaveBeenCalled();

  await pressBack();
  expect(onLeave).not.toHaveBeenCalled();
  expect(address()).toBe(HOME);
  expect(openPage).toHaveBeenCalledOnce();
});

it("leaves the page on the first Back after a reload during the call", async () => {
  await show(true);
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));

  await show(false);
  await pressBack();
  expect(address()).toBe(HOME);
  expect(openPage).toHaveBeenCalledOnce();
});

it("keeps a call that starts while the old step is still being taken away", async () => {
  const goBack = window.history.back.bind(window.history);
  const held = vi.spyOn(window.history, "back").mockImplementation(() => {});
  await show(true);
  await show(false);
  await show(true);
  held.mockRestore();
  await act(async () => goBack());
  expect(onLeave).not.toHaveBeenCalled();

  await pressBack();
  expect(onLeave).toHaveBeenCalledOnce();
  expect(address()).toBe(ROOM);
});

it("does not step back over another page that is already loading", async () => {
  await show(true);
  const stepBack = vi.spyOn(window.history, "back");
  window.dispatchEvent(new Event("beforeunload"));
  await show(false);
  expect(stepBack).not.toHaveBeenCalled();
});

it("still leaves the call on Back when the browser restored the page from memory", async () => {
  await show(false);
  window.dispatchEvent(new Event("beforeunload"));
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));

  await show(true);
  await pressBack();
  expect(onLeave).toHaveBeenCalledOnce();
  expect(address()).toBe(ROOM);
});
