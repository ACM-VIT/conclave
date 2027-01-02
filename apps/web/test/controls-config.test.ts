import { describe, expect, it } from "vitest";
import {
  buildControlsConfig,
  type ControlsBarProps,
} from "../src/app/components/controls-config";
import {
  buildPaletteActions,
  type PaletteDevices,
} from "../src/app/components/command-palette-actions";

const NO_DEVICES: PaletteDevices = { audioInput: [], audioOutput: [], videoInput: [] };

const noop = () => {};
const noopAsync = async () => true;

const buildProps = (isMuted: boolean): ControlsBarProps => ({
  roomId: "test-room",
  isMuted,
  isCameraOff: false,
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
});

describe("microphone control", () => {
  it.each([
    { isMuted: false, label: "Mute" },
    { isMuted: true, label: "Unmute" },
  ])("shows $label immediately", ({ isMuted, label }) => {
    const mic = buildControlsConfig(buildProps(isMuted)).center.find(
      (control) => control.id === "mic",
    );

    expect(mic?.label).toBe(label);
    expect(mic?.loading).not.toBe(true);
  });

  it("says a chosen microphone is not sending yet, and can still be muted", () => {
    const starting = { ...buildProps(false), isMicrophoneStarting: true };
    const mic = buildControlsConfig(starting).center.find((control) => control.id === "mic");
    expect(mic).toMatchObject({ label: "Mute, microphone starting", loading: true, disabled: false });
    expect(buildPaletteActions(starting, NO_DEVICES).find((action) => action.id === "mic")?.disabled).toBe(false);
  });

  it("shows a muted microphone as muted while its path opens", () => {
    const muted = { ...buildProps(true), isMicrophoneStarting: true };
    const mic = buildControlsConfig(muted).center.find((control) => control.id === "mic");
    expect(mic).toMatchObject({ label: "Unmute", loading: false, variant: "muted" });
  });
});

describe("screen sharing", () => {
  const offers = (props: ControlsBarProps) => {
    const { center, overflow } = buildControlsConfig(props);
    return [...center, ...overflow, ...buildPaletteActions(props, NO_DEVICES)].some(
      ({ label }) => label === "Share screen",
    );
  };

  it.each([{ compact: true }, { slim: true }, {}])(
    "is offered only where the browser can share (%o)",
    (layout) => {
      const props = { ...buildProps(false), ...layout };
      expect(offers(props)).toBe(true);
      expect(offers({ ...props, onToggleScreenShare: undefined })).toBe(false);
    },
  );
});

describe("shared browser controls", () => {
  it("keeps navigation and close actions available while a browser is active", () => {
    const overflow = buildControlsConfig({
      ...buildProps(false),
      isAdmin: true,
      showBrowserControls: true,
      isBrowserActive: true,
      onLaunchBrowser: noopAsync,
      onNavigateBrowser: noopAsync,
      onCloseBrowser: noopAsync,
    }).overflow;

    expect(overflow.find((row) => row.id === "browser-navigate")).toMatchObject({
      label: "Navigate shared browser",
      opensBrowserLauncher: true,
    });
    expect(overflow.find((row) => row.id === "browser")).toMatchObject({
      label: "Close shared browser",
    });
  });
});

describe("screen share control", () => {
  it.each([
    { activeScreenShareId: "somebody-else" },
    { isAudioOnly: true },
  ])("says the host turned sharing off, whatever else holds it back (%o)", (alsoHeldBack) => {
    const props = { ...buildProps(false), isScreenShareDisabledByHost: true, ...alsoHeldBack };
    const share = buildControlsConfig(props).center.find((control) => control.id === "screen-share");
    expect(share).toMatchObject({ label: "Screen sharing disabled by host", disabled: true });
  });
});
