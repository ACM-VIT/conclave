// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import VideoEffectsPanel from "../src/app/components/VideoEffectsPanel";
import { useMeetPictureInPicture } from "../src/app/hooks/useMeetPictureInPicture";
import { useMirrorMyVideo } from "../src/app/hooks/useMirrorMyVideo";
import { isSelfViewMirrored, writeMirrorMyVideo } from "../src/app/lib/mirror-my-video";
import { DEFAULT_VIDEO_EFFECTS } from "../src/app/lib/video-effects";

const KEY = "conclave:mirror-my-video";
let container: HTMLDivElement;
let root: Root;

const cameraFacing = (facingMode?: string) =>
  ({
    getVideoTracks: () => [{ kind: "video", readyState: "live", enabled: true, getSettings: () => ({ facingMode }) }],
  }) as unknown as MediaStream;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Choice() {
  return <output>{useMirrorMyVideo() ? "mirrored" : "as sent"}</output>;
}

const choices = () => [...container.querySelectorAll("output")].map((node) => node.textContent);

const refuseToStore = () => {
  const storage = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.getItem(key),
    setItem: () => { throw new Error("QuotaExceededError"); },
  });
  return () => vi.stubGlobal("localStorage", storage);
};

it("gives every view the same choice, starting mirrored", async () => {
  await act(async () => root.render(<><Choice /><Choice /></>));
  expect(choices()).toEqual(["mirrored", "mirrored"]);

  await act(async () => writeMirrorMyVideo(false));
  expect(choices()).toEqual(["as sent", "as sent"]);

  await act(async () => writeMirrorMyVideo(true));
  expect(choices()).toEqual(["mirrored", "mirrored"]);
});

it("keeps the choice for the next visit", async () => {
  writeMirrorMyVideo(false);
  vi.resetModules();
  const nextVisit = await import("../src/app/lib/mirror-my-video");
  expect(nextVisit.readMirrorMyVideo()).toBe(false);
});

it("follows a choice made in another tab", async () => {
  await act(async () => root.render(<Choice />));
  localStorage.setItem(KEY, "off");
  await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: KEY })));
  expect(choices()).toEqual(["as sent"]);
});

it("still flips when the browser refuses to store the choice", async () => {
  await act(async () => root.render(<Choice />));
  const storeAgain = refuseToStore();
  await act(async () => writeMirrorMyVideo(false));
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(choices()).toEqual(["as sent"]);
  storeAgain();
  await act(async () => writeMirrorMyVideo(true));
  expect(choices()).toEqual(["mirrored"]);
});

it("takes a later choice from another tab over one it could not store", async () => {
  await act(async () => root.render(<Choice />));
  const storeAgain = refuseToStore();
  await act(async () => writeMirrorMyVideo(false));
  expect(localStorage.getItem(KEY)).toBeNull();
  storeAgain();
  await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "something-else" })));
  expect(choices()).toEqual(["as sent"]);
  localStorage.setItem(KEY, "on");
  await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: KEY })));
  expect(choices()).toEqual(["mirrored"]);
});

it("never mirrors a rear camera", () => {
  expect(isSelfViewMirrored(true, cameraFacing("environment"))).toBe(false);
  expect(isSelfViewMirrored(true, cameraFacing("user"))).toBe(true);
  expect(isSelfViewMirrored(true, cameraFacing())).toBe(true);
  expect(isSelfViewMirrored(false, cameraFacing("user"))).toBe(false);
});

it("the effects preview follows the choice", async () => {
  const show = (mirrorLocalPreview: boolean) =>
    act(async () =>
      root.render(
        <VideoEffectsPanel
          effects={DEFAULT_VIDEO_EFFECTS}
          onEffectsChange={() => {}}
          localStream={null}
          mirrorLocalPreview={mirrorLocalPreview}
          isCameraOff
          status="off"
          error={null}
          activeCount={0}
          onClose={() => {}}
          deferPreload
        />,
      ),
    );
  const isFlipped = () => container.querySelector("video")!.classList.contains("scale-x-[-1]");
  await show(false);
  expect(isFlipped()).toBe(false);
  await show(true);
  expect(isFlipped()).toBe(true);
});

const drawnScale = async ({ mirrorLocalPreview, share }: { mirrorLocalPreview: boolean; share?: MediaStream }) => {
  vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw, 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  Object.defineProperty(document, "pictureInPictureEnabled", { configurable: true, value: true });
  const picture = new MediaStream();
  let scale = 1;
  const saved: number[] = [];
  const drawn: number[] = [];
  const context = {
    save: () => saved.push(scale),
    restore: () => { scale = saved.pop()!; },
    translate: () => {},
    scale: (x: number) => { scale *= x; },
    drawImage: () => drawn.push(scale),
    measureText: () => { drawn.push(scale); return { width: 10 }; },
    fillRect: () => {}, beginPath: () => {}, roundRect: () => {}, fill: () => {}, fillText: () => {},
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  Object.assign(HTMLCanvasElement.prototype, { captureStream: () => Object.assign(new MediaStream(), { getTracks: () => [] }) });
  vi.spyOn(HTMLVideoElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "readyState", "get").mockReturnValue(4);
  Object.assign(HTMLVideoElement.prototype, {
    videoWidth: 640,
    videoHeight: 360,
    requestPictureInPicture: async () => Object.assign(new EventTarget(), { width: 320, height: 180 }),
  });
  let enter = async () => {};
  function Call() {
    enter = useMeetPictureInPicture({
      isJoined: true,
      localStream: picture,
      mirrorLocalPreview,
      participants: new Map(),
      activeSpeakerId: null,
      presentationStream: share ?? null,
      presenterName: "Ada",
      currentUserId: "ada",
      isCameraOff: false,
      userEmail: "",
      getDisplayName: () => "Ada",
    }).enterPiP;
    return null;
  }
  await act(async () => root.render(<Call />));
  await act(async () => {
    await enter();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return drawn.slice(0, 2);
};

it("the browser's small window follows the choice and keeps its label readable", async () => {
  expect(await drawnScale({ mirrorLocalPreview: true })).toEqual([-1, 1]);
});

it("the browser's small window shows the picture as sent when mirroring is off", async () => {
  expect(await drawnScale({ mirrorLocalPreview: false })).toEqual([1, 1]);
});

it("the browser's small window never mirrors a shared screen", async () => {
  expect(await drawnScale({ mirrorLocalPreview: true, share: new MediaStream() })).toEqual([1, 1]);
});
