// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import GridLayout from "../src/app/components/GridLayout";
import LocalVideoTile from "../src/app/components/LocalVideoTile";
import { DEFAULT_MEET_VIEW_SETTINGS } from "../src/app/lib/meet-view";

vi.mock("../src/app/components/games/GameTileOverlay", () => ({
  default: () => null,
}));

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const showOwnTile = (state: { isCameraOff: boolean; isCameraHeldBack: boolean }) => {
  act(() =>
    root!.render(
      <LocalVideoTile
        {...state}
        stream={new MediaStream()}
        isMuted={false}
        isHandRaised={false}
        isMirrorCamera
        displayName="Ada"
        userEmail="ada"
      />,
    ),
  );
  return host;
};

it("tells the person others cannot see them and keeps showing their own picture", () => {
  const tile = showOwnTile({ isCameraOff: false, isCameraHeldBack: true });
  expect(tile.querySelector('[role="status"]')?.textContent).toBe("Others can't see you");
  expect(tile.querySelector("video")?.classList.contains("hidden")).toBe(false);

  expect(
    showOwnTile({ isCameraOff: false, isCameraHeldBack: false }).querySelector('[role="status"]'),
  ).toBeNull();
});

it("says nothing more than usual when the person turned the camera off", () => {
  expect(
    showOwnTile({ isCameraOff: true, isCameraHeldBack: true }).querySelector('[role="status"]'),
  ).toBeNull();
});
