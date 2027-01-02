// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useVideoEffects } from "../src/app/hooks/useVideoEffects";
import { DEFAULT_VIDEO_EFFECTS, type VideoEffectsState } from "../src/app/lib/video-effects";

class Track extends EventTarget {
  static made = 0;
  readonly id = `track-${Track.made++}`;
  readonly kind = "video";
  readonly enabled = true;
  readonly muted = false;
  readyState = "live";
  contentHint = "";
  getSettings = () => ({ width: 640, height: 360, frameRate: 30 });
  getConstraints = () => ({});
  getCapabilities = () => ({});
  applyConstraints = async () => {};
  requestFrame() {}
  clone = () => new Track();
  stop() {
    this.readyState = "ended";
  }
}

class Stream {
  readonly id = "stream";
  readonly active = true;
  constructor(private readonly tracks: Track[] = [new Track()]) {}
  getTracks = () => this.tracks;
  getVideoTracks = () => this.tracks;
  getAudioTracks = () => [];
  addTrack(track: Track) {
    this.tracks.push(track);
  }
}

class SilentWorker extends EventTarget {
  postMessage() {}
  terminate() {}
}

const picture = (width: number, height: number) => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4).fill(150),
});

const lastDrawn = new Map<HTMLCanvasElement, unknown>();
let outgoing: HTMLCanvasElement;

const brush = (canvas: HTMLCanvasElement) =>
  new Proxy({} as Record<string, unknown>, {
    get: (target, name) => {
      if (name === "canvas") return canvas;
      if (name === "getImageData") return (_x: number, _y: number, width: number, height: number) => picture(width, height);
      if (name === "createImageData") return picture;
      if (name === "drawImage") return (drawn: unknown) => lastDrawn.set(canvas, drawn);
      if (String(name).startsWith("create")) return () => ({ addColorStop() {} });
      return target[String(name)] ?? (() => undefined);
    },
    set: (target, name, value) => {
      target[String(name)] = value;
      return true;
    },
  });

let root: Root;
let isReady: boolean;

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const newCamera = () => new Stream() as unknown as MediaStream;
const camera = newCamera();
const processed = { current: null as MediaStreamTrack | null };

function Camera({ effects, source }: { effects: VideoEffectsState; source: MediaStream }) {
  isReady = useVideoEffects({ sourceStream: source, effects, processedVideoTrackRef: processed }).processedTrackReady;
  return null;
}

const choose = async (effects: Partial<VideoEffectsState>, source = camera) => {
  await act(async () => root.render(<Camera effects={{ ...DEFAULT_VIDEO_EFFECTS, ...effects }} source={source} />));
  await wait(3000);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("MediaStream", Stream);
  vi.stubGlobal("Worker", SilentWorker);
  vi.stubGlobal("HTMLMediaElement", Object.assign(HTMLMediaElement, { HAVE_CURRENT_DATA: 2 }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return brush(this) as never;
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", {
    configurable: true,
    value(this: HTMLCanvasElement) {
      outgoing = this;
      return new Stream();
    },
  });
  const video = HTMLVideoElement.prototype;
  vi.spyOn(video, "play").mockResolvedValue(undefined);
  for (const [name, value] of Object.entries({ readyState: 4, videoWidth: 640, videoHeight: 360, currentTime: 1, paused: false, srcObject: null })) {
    Object.defineProperty(video, name, { configurable: true, get: () => value, set: () => {} });
  }
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("gives out a picture that hides nothing at once", async () => {
  await choose({ studioLighting: true });
  expect(isReady).toBe(true);
});

it("gives out no picture while the person is not cut out and the uploaded picture is not read yet", async () => {
  await choose({ background: "custom", customBackgroundId: "custom-background-1" });
  expect(isReady).toBe(false);
});

it("does not ask for a picture that fails to load again on every frame", async () => {
  const requests: string[] = [];
  vi.stubGlobal(
    "Image",
    class {
      onerror: (() => void) | null = null;
      set src(value: string) {
        requests.push(value);
        queueMicrotask(() => this.onerror?.());
      }
    },
  );
  await choose({ background: "deep-sea" });
  expect(requests).toEqual(Array(2).fill("/effects/backgrounds/deep-sea.webp"));
});

it("does not go back to the room when a background chosen in the call never gets to cut the person out", async () => {
  await choose({ studioLighting: true });
  expect(lastDrawn.get(outgoing)).toBeInstanceOf(HTMLVideoElement);
  await choose({ studioLighting: true, background: "blur-strong" });
  await wait(6000);
  expect(lastDrawn.get(outgoing)).not.toBeInstanceOf(HTMLVideoElement);
});

it("keeps the last picture through a camera switch and is ready again only with the new camera", async () => {
  const effects = { studioLighting: true };
  await choose(effects);
  const last = processed.current;

  Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", { configurable: true, value: () => new Stream([]) });
  await choose(effects, newCamera());
  expect(isReady).toBe(false);
  expect(processed.current).toBe(last);
  expect(last?.readyState).toBe("live");

  Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", { configurable: true, value: () => new Stream() });
  await choose(effects, newCamera());
  expect(isReady).toBe(true);
  expect(processed.current).not.toBe(last);
});
