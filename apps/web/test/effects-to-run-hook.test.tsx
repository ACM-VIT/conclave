// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_VIDEO_EFFECTS, type VideoEffectsState } from "../src/app/lib/video-effects";

const DATA_URL = "data:image/png;base64,AA==";

class FakeImage {
  static requested: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = "";
  constructor() {
    FakeImage.requested.push(this);
  }
  decode = async () => {};
}

let root: Root;
let running: VideoEffectsState;
let choose: (effects: Partial<VideoEffectsState>) => Promise<void>;

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const latest = () => FakeImage.requested.at(-1)!;
const settle = (how: "onload" | "onerror") =>
  act(async () => {
    latest()[how]!();
    await vi.advanceTimersByTimeAsync(0);
  });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeImage.requested = [];
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { useEffectsToRun } = await import("../src/app/hooks/useEffectsToRun");
  function Camera({ effects }: { effects: VideoEffectsState }) {
    running = useEffectsToRun(effects);
    return null;
  }
  root = createRoot(document.createElement("div"));
  choose = (effects) => act(async () => root.render(<Camera effects={{ ...DEFAULT_VIDEO_EFFECTS, ...effects }} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("blurs the room until an uploaded picture has been read, and then shows the picture", async () => {
  const upload = { background: "custom", customBackgroundId: "custom-background-1", filter: "crown" } as const;
  await choose(upload);
  expect(running).toMatchObject({ background: "blur-strong", filter: "crown" });
  await choose({ ...upload, customBackgroundDataUrl: DATA_URL });
  await settle("onload");
  expect(running).toMatchObject({ background: "custom", customBackgroundDataUrl: DATA_URL });
});

it("blurs the room when a picture fails, asks again after growing pauses, and shows it once it loads", async () => {
  await choose({ background: "deep-sea" });
  expect(running.background).toBe("deep-sea");
  await settle("onerror");
  expect(running.background).toBe("blur-strong");

  for (const pause of [2000, 4000, 8000]) {
    const before = FakeImage.requested.length;
    await wait(pause - 1);
    expect(FakeImage.requested).toHaveLength(before);
    await wait(1);
    expect(FakeImage.requested).toHaveLength(before + 1);
    expect(running.background).toBe("blur-strong");
    if (pause < 8000) await settle("onerror");
  }
  await settle("onload");
  expect(running.background).toBe("deep-sea");
});

it("blurs the room while a picture takes longer than five seconds", async () => {
  await choose({ background: "deep-sea" });
  await wait(4999);
  expect(running.background).toBe("deep-sea");
  await wait(1);
  expect(running.background).toBe("blur-strong");
  await settle("onload");
  expect(running.background).toBe("deep-sea");
  expect(FakeImage.requested).toHaveLength(1);
});

it("stops asking for a failed picture that is no longer chosen", async () => {
  await choose({ background: "deep-sea" });
  await settle("onerror");
  await choose({ background: "blur-light" });
  await wait(120_000);
  expect(FakeImage.requested).toHaveLength(1);
  expect(running.background).toBe("blur-light");
});
