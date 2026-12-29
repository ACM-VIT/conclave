// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMeetPopout } from "../src/app/hooks/useMeetPopout";

let root: Root;
let miniView: Document;
let openMiniView: () => Promise<void>;

const Call = (state: { isCameraOff: boolean; isCameraHeldBack: boolean }) => {
  const popout = useMeetPopout({
    ...state,
    isJoined: true,
    localStream: null,
    participants: new Map(),
    activeSpeakerId: null,
    currentUserId: "ada",
    isMuted: false,
    mirrorLocalPreview: true,
    getDisplayName: () => "Ada",
    onToggleMute: () => {},
    onToggleCamera: () => {},
    onLeave: () => {},
  });
  openMiniView = popout.openPopout;
  return null;
};

const show = (state: { isCameraOff: boolean; isCameraHeldBack: boolean }) =>
  act(async () => root.render(<Call {...state} />));

const notice = () => miniView.querySelector<HTMLElement>('[role="status"]:not([hidden])')?.textContent ?? null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  miniView = document.implementation.createHTMLDocument("");
  const target = Object.assign(new EventTarget(), { document: miniView, closed: false, close: () => {} });
  Object.assign(window, { documentPictureInPicture: { requestWindow: async () => target } });
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(window, "documentPictureInPicture");
  vi.unstubAllGlobals();
});

it("the mini view says others cannot see you only while the camera is held back", async () => {
  await show({ isCameraOff: false, isCameraHeldBack: false });
  await act(() => openMiniView());
  expect(miniView.querySelector(".video-tile")).not.toBeNull();
  expect(notice()).toBeNull();

  await show({ isCameraOff: false, isCameraHeldBack: true });
  expect(notice()).toBe("Others can't see you");

  await show({ isCameraOff: true, isCameraHeldBack: true });
  expect(notice()).toBeNull();

  await show({ isCameraOff: false, isCameraHeldBack: false });
  expect(notice()).toBeNull();
});
