// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ControlsBar from "../src/app/components/ControlsBar";
import type { ControlsBarProps } from "../src/app/components/controls-config";
import { useMutedTalkNote } from "../src/app/hooks/useMutedTalkNote";
import { createNoiseCancellationPipeline } from "../src/app/lib/noise-cancellation";
import { captureGeneration } from "../src/app/lib/media-captures";
import { FakeAudioContext, FakeStream, installMediaWorld, World, type FakeTrack } from "./in-call-rig";

const ear = vi.hoisted(() => ({ hearsTalk: false }));
vi.mock("../src/app/lib/speech-probability", () => ({ SPEECH_FRAME: 480, loadSpeechProbability: async () => () => 1 }));
vi.mock("../src/app/lib/talk-detector", () => ({ TALK_SAMPLE_RATE: 48_000, createTalkDetector: () => () => ear.hearsTalk }));

const noop = () => {};
const bar: ControlsBarProps = {
  isMuted: true,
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

let root: Root;
let container: HTMLDivElement;
let world: World;
let microphone: FakeTrack;
let stream: FakeStream;

function Call({ isMuted, hasAudience }: { isMuted: boolean; hasAudience: boolean }) {
  const consumersRef = useRef(new Map());
  const mutedTalkNote = useMutedTalkNote({
    isMuted,
    hasAudience,
    localStream: stream as unknown as MediaStream,
    consumersRef,
  });
  return <ControlsBar {...bar} isMuted={isMuted} mutedTalkNote={mutedTalkNote} />;
}

const setMuted = async (isMuted: boolean, hasAudience = true) => {
  microphone.enabled = !isMuted;
  await act(async () => root.render(<Call isMuted={isMuted} hasAudience={hasAudience} />));
};
const useMicrophone = async (next: FakeTrack) => {
  microphone = next;
  stream = new FakeStream([next]);
  await setMuted(true);
};
const close = () => act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Dismiss tip"]')!.click());
const showPage = async (isShown: boolean) => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(!isShown);
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
};
const talk = async (seconds: number) => {
  ear.hearsTalk = true;
  await act(async () => vi.advanceTimersByTime(seconds * 1_000));
  ear.hearsTalk = false;
};
const quiet = (seconds: number) => act(async () => vi.advanceTimersByTime(seconds * 1_000));
const isTold = () => [...container.querySelectorAll('[role="status"]')].some(({ textContent }) => textContent === "You're muted");
const clones = () => world.tracks.filter(({ source }) => source === "clone");
const openEars = () => ({
  clones: clones().filter(({ readyState }) => readyState === "live").length,
  contexts: world.contexts.filter(({ state }) => state !== "closed").length,
});

beforeEach(() => {
  vi.useFakeTimers();
  world = new World();
  installMediaWorld(world);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
  microphone = world.track("audio", "device");
  stream = new FakeStream([microphone]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  ear.hearsTalk = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ADR 0109: talking while muted", () => {
  it("says so once, for a few seconds, and not at every sentence", async () => {
    await setMuted(true);
    expect(isTold()).toBe(false);
    await talk(1);
    expect(isTold()).toBe(true);
    await talk(6);
    expect(isTold()).toBe(false);
    await quiet(20);
    await talk(5);
    expect(isTold()).toBe(false);
    await quiet(61);
    await talk(1);
    expect(isTold()).toBe(true);
  });

  it("goes away at the unmute and comes back after the next mute", async () => {
    await setMuted(true);
    await talk(1);
    await setMuted(false);
    expect(isTold()).toBe(false);
    await talk(5);
    expect(isTold()).toBe(false);
    await setMuted(true);
    await talk(1);
    expect(isTold()).toBe(true);
  });

  it("stays away for the rest of this mute once it was closed", async () => {
    await setMuted(true);
    await talk(1);
    await close();
    expect(isTold()).toBe(false);
    await quiet(120);
    await talk(5);
    expect(isTold()).toBe(false);
    expect(openEars()).toEqual({ clones: 0, contexts: 0 });
  });

  it.each([
    ["another microphone is used", () => useMicrophone(world.track("audio", "device", "headset"))],
    ["everybody else is gone for a moment", async () => {
      await setMuted(true, false);
      await setMuted(true);
    }],
  ])("does not come back when %s", async (_, change) => {
    await setMuted(true);
    await talk(1);
    await quiet(6);
    await change();
    await talk(1);
    expect(isTold()).toBe(false);

    await quiet(61);
    await talk(1);
    expect(isTold()).toBe(true);
    await close();
    await change();
    await quiet(61);
    await talk(1);
    expect(isTold()).toBe(false);
  });

  it("does not listen while the page is out of sight", async () => {
    await setMuted(true);
    await showPage(false);
    expect(openEars()).toEqual({ clones: 0, contexts: 0 });
    await showPage(true);
    expect(openEars()).toEqual({ clones: 1, contexts: 1 });
    await talk(1);
    expect(isTold()).toBe(true);
  });

  it.each(["AudioContext", "createMediaStreamSource"])("keeps nothing open when the browser fails at %s", async (step) => {
    const refuse = () => {
      throw new Error("no audio hardware");
    };
    if (step === "AudioContext") vi.stubGlobal("AudioContext", class { constructor() { refuse(); } });
    else vi.spyOn(FakeAudioContext.prototype, "createMediaStreamSource").mockImplementation(refuse);
    vi.spyOn(console, "warn").mockImplementation(noop);
    await setMuted(true);
    expect(clones()).toHaveLength(1);
    expect(openEars()).toEqual({ clones: 0, contexts: 0 });
  });

  it("listens in the audio context of the noise filter when the call has one, and leaves it running", async () => {
    const filter = await createNoiseCancellationPipeline(microphone as unknown as MediaStreamTrack, captureGeneration());
    await useMicrophone(filter.outputTrack as unknown as FakeTrack);
    expect(openEars()).toEqual({ clones: 1, contexts: 1 });
    await talk(1);
    expect(isTold()).toBe(true);
    await setMuted(false);
    expect(openEars()).toEqual({ clones: 0, contexts: 1 });
    filter.cleanup();
  });

  it("listens to its own copy, leaves the microphone muted and lets go at the unmute", async () => {
    await setMuted(true);
    await talk(1);
    expect(microphone.enabled).toBe(false);
    expect(clones().map(({ enabled, readyState }) => ({ enabled, readyState }))).toEqual([{ enabled: true, readyState: "live" }]);
    await setMuted(false);
    expect(clones().map(({ readyState }) => readyState)).toEqual(["ended"]);
    expect(world.contexts.map(({ state }) => state)).toEqual(["closed"]);
  });

  it("does not listen in Firefox, where a live copy turns the recording light back on", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; rv:140.0) Gecko/20100101 Firefox/140.0");
    await setMuted(true);
    await talk(5);
    expect(clones()).toEqual([]);
    expect(isTold()).toBe(false);
  });
});
