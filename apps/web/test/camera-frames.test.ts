// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Track = { enabled: boolean; muted: boolean; stats?: { totalFrames: number } | null };

let showPicture: () => void;
let renderPage: () => void;
let countCameraFrames: (track: MediaStreamTrack) => { read: () => number | null; close: () => void };

const count = (track: Track) => countCameraFrames(track as unknown as MediaStreamTrack);

beforeEach(async () => {
  const pictureRequests = new Map<number, () => void>();
  const renderRequests = new Map<number, () => void>();
  let requested = 0;
  const requestIn = (requests: Map<number, () => void>) => (callback: () => void) => {
    requests.set((requested += 1), callback);
    return requested;
  };
  const run = (requests: Map<number, () => void>) => () => {
    const due = [...requests.values()];
    requests.clear();
    due.forEach((callback) => callback());
  };
  showPicture = run(pictureRequests);
  renderPage = run(renderRequests);
  const isPlaying = new WeakSet<object>();
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("requestAnimationFrame", requestIn(renderRequests));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => renderRequests.delete(id));
  Object.defineProperties(HTMLVideoElement.prototype, {
    requestVideoFrameCallback: { configurable: true, value: requestIn(pictureRequests) },
    cancelVideoFrameCallback: { configurable: true, value: (id: number) => pictureRequests.delete(id) },
    srcObject: { configurable: true, writable: true, value: null },
    paused: { configurable: true, get() { return !isPlaying.has(this); } },
    play: { configurable: true, value: async function (this: object) { isPlaying.add(this); } },
  });
  vi.resetModules();
  ({ countCameraFrames } = await import("../src/app/lib/camera-frames"));
});

afterEach(() => vi.unstubAllGlobals());

describe("a browser that counts the camera's frames itself", () => {
  it("gives that count, and nothing while the app has switched the track off", () => {
    const track = { enabled: true, muted: false, stats: { totalFrames: 12 } };
    const frames = count(track);
    expect(frames.read()).toBe(12);
    track.stats.totalFrames = 40;
    expect(frames.read()).toBe(40);
    track.enabled = false;
    expect(frames.read()).toBeNull();
  });
});

describe("a browser that does not", () => {
  const look = (frames: { read: () => number | null }) => {
    renderPage();
    return frames.read();
  };

  it("counts the pictures a hidden video shows, and says so when they stop", () => {
    const frames = count({ enabled: true, muted: false });
    showPicture();
    showPicture();
    expect(look(frames)).toBe(2);
    expect(look(frames)).toBe(2);
    showPicture();
    expect(look(frames)).toBe(3);
  });

  it("cannot tell while the page is not drawn", () => {
    const frames = count({ enabled: true, muted: false });
    showPicture();
    expect(look(frames)).toBe(1);
    expect(frames.read()).toBeNull();
    expect(frames.read()).toBeNull();
    expect(look(frames)).toBe(1);
  });

  it("cannot tell until it has counted a picture once, and can for every camera after that", () => {
    const first = count({ enabled: true, muted: false });
    expect(look(first)).toBeNull();
    showPicture();
    expect(look(first)).toBe(1);
    first.close();
    expect(look(count({ enabled: true, muted: false }))).toBe(0);
  });

  it("can tell at once when the browser itself says the camera is muted", () => {
    expect(look(count({ enabled: true, muted: true }))).toBe(0);
  });
});
