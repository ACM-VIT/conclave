// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import CameraPreviewPanels from "../src/app/components/CameraPreviewPanels";
import { useLocalCameraPreview } from "../src/app/hooks/useLocalCameraPreview";
import type { StoppedCamera } from "../src/app/hooks/useStoppedCamera";
import { DEFAULT_MEDIA_QUALITY_SETTINGS } from "../src/app/lib/media-quality-settings";
import { DEFAULT_VIDEO_EFFECTS } from "../src/app/lib/video-effects";

type Panel = "effects" | "settings";
type CallCamera = Pick<StoppedCamera, "isStopped" | "isTold">;

const PUBLIC_ONCE_BACK = { isStopped: true, isTold: true };
const STILL_TRYING = { isStopped: true, isTold: false };
const GIVES_PICTURES = { isStopped: false, isTold: false };

const noop = () => {};
const tryAgain = vi.fn();
const openPrivately = vi.fn(() => new Promise<MediaStream>(noop));
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  await Promise.all([
    import("../src/app/components/VideoEffectsPanel"),
    import("../src/app/components/DeviceSettingsPanel"),
  ]);
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  tryAgain.mockClear();
  openPrivately.mockClear();
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: openPrivately,
      enumerateDevices: async () => [],
      addEventListener: noop,
      removeEventListener: noop,
    },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function Meeting({ panel, callCamera, isCameraOn }: { panel: Panel; callCamera: CallCamera; isCameraOn: boolean }) {
  const preview = useLocalCameraPreview({ stoppedCamera: { ...callCamera, tryAgain }, isCallCameraOn: isCameraOn });
  const camera = {
    localStream: preview.stream,
    isCameraPreviewStarting: preview.isStarting,
    cameraPreviewError: preview.error,
    onStartCameraPreview: preview.start,
    onStopCameraPreview: preview.stop,
    onClose: noop,
  };
  return (
    <CameraPreviewPanels
      effects={
        panel === "effects"
          ? {
              ...camera,
              effects: DEFAULT_VIDEO_EFFECTS,
              onEffectsChange: noop,
              isCameraOff: false,
              status: "off",
              error: null,
              activeCount: 0,
              deferPreload: true,
            }
          : null
      }
      settings={
        panel === "settings"
          ? {
              ...camera,
              isLocalVideoLive: false,
              isPreviewOnly: false,
              mirrorLocalPreview: false,
              mediaQualitySettings: DEFAULT_MEDIA_QUALITY_SETTINGS,
              onMediaQualitySettingsChange: noop,
            }
          : null
      }
    />
  );
}

const render = async (panel: Panel, callCamera: CallCamera, isCameraOn = callCamera.isStopped) => {
  await act(async () => root.render(<Meeting panel={panel} callCamera={callCamera} isCameraOn={isCameraOn} />));
  await vi.waitFor(() => expect(container.querySelector("aside")).not.toBeNull());
};

const tryAgainButtons = () =>
  [...container.querySelectorAll("button")].filter((button) => button.textContent?.trim() === "Try again");

it.each(["effects", "settings"] as const)(
  "brings the call's own camera back from the %s panel, not one only its owner sees",
  async (panel) => {
    await render(panel, PUBLIC_ONCE_BACK);
    expect(container.textContent).toContain("No picture from your camera");
    expect(container.textContent).not.toContain("Camera is off");
    expect(container.textContent).not.toContain("Your camera stays off");
    expect(tryAgainButtons()).toHaveLength(1);

    await act(async () => tryAgainButtons()[0].click());

    expect(tryAgain).toHaveBeenCalledTimes(1);
    expect(openPrivately).not.toHaveBeenCalled();
  },
);

it("opens no camera of its own while the call is still opening the stopped one", async () => {
  await render("settings", STILL_TRYING);
  expect(openPrivately).not.toHaveBeenCalled();
  expect(tryAgain).not.toHaveBeenCalled();
  expect(tryAgainButtons()).toHaveLength(0);
});

it("opens no camera of its own while the call's camera is on and only the line is down", async () => {
  await render("settings", GIVES_PICTURES, true);
  expect(openPrivately).not.toHaveBeenCalled();
  await render("settings", GIVES_PICTURES, false);
  expect(openPrivately).toHaveBeenCalledTimes(1);
});

it("lets go of a private preview when the call's camera stops", async () => {
  const stop = vi.fn();
  const track = { kind: "video", readyState: "live", stop, addEventListener: noop };
  openPrivately.mockResolvedValueOnce({
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream);
  await render("settings", GIVES_PICTURES);
  expect(openPrivately).toHaveBeenCalledTimes(1);
  expect(stop).not.toHaveBeenCalled();

  await render("settings", PUBLIC_ONCE_BACK);

  expect(stop).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("No picture from your camera");
});
