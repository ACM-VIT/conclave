// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ControlsBar from "../src/app/components/ControlsBar";
import type { ControlsBarProps } from "../src/app/components/controls-config";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const noop = () => {};
const inCall: ControlsBarProps = {
  isMuted: false,
  isCameraOff: true,
  isScreenSharing: false,
  activeScreenShareId: null,
  isChatOpen: false,
  unreadCount: 0,
  isHandRaised: false,
  reactionOptions: [],
  onToggleMute: noop,
  onToggleCamera: noop,
  onToggleScreenShare: noop,
  onToggleChat: noop,
  onToggleHandRaised: noop,
  onSendReaction: noop,
  onLeave: noop,
};

const micButtons = async (props: Partial<ControlsBarProps>) => {
  await act(async () => root.render(<ControlsBar {...inCall} {...props} />));
  return [...container.querySelectorAll<HTMLButtonElement>("button")]
    .filter((button) => /^(Mute|Unmute)/.test(button.getAttribute("aria-label") ?? ""))
    .map((button) => ({
      label: button.getAttribute("aria-label"),
      busy: button.getAttribute("aria-busy"),
      spins: button.querySelector("svg.animate-spin") !== null,
    }));
};

describe.each([
  ["desktop", false],
  ["phone", true],
])("the mic button on the %s bar", (_, compact) => {
  it("shows a spinner until the microphone is heard, and none after", async () => {
    expect(await micButtons({ compact, isMicrophoneStarting: true })).toEqual([
      { label: "Mute, microphone starting", busy: "true", spins: true },
    ]);
    expect(await micButtons({ compact, isMicrophoneStarting: false })).toEqual([
      { label: "Mute", busy: null, spins: false },
    ]);
  });

  it("shows muted at once when mute is pressed while it starts", async () => {
    expect(await micButtons({ compact, isMuted: true, isMicrophoneStarting: true })).toEqual([
      { label: "Unmute", busy: null, spins: false },
    ]);
  });
});
