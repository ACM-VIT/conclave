// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSilentMicrophone } from "../src/app/hooks/useSilentMicrophone";

const SILENCE = 0;
const QUIET_ROOM = 1 / 32_768;
const VOICE = 0.2;

let level: number;
let clock: number;
let root: Root;
let dismiss: () => void;

class Microphone {
  readyState = "live";
  enabled = true;
  muted = false;
  constructor(readonly label: string) {}
  clone() {
    return new Microphone(this.label);
  }
  stop() {
    this.readyState = "ended";
  }
}

class Context {
  state = "running";
  sampleRate = 48_000;
  get currentTime() {
    return clock;
  }
  createAnalyser() {
    return { fftSize: 0, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(level) };
  }
  createMediaStreamSource() {
    return { connect() {} };
  }
  resume = async () => {};
  close = async () => {};
}

const call = { isShown: false };

function Call({ microphone, isLive }: { microphone: Microphone; isLive: boolean }) {
  const silent = useSilentMicrophone({
    isLive,
    localStream: { getAudioTracks: () => [microphone] } as unknown as MediaStream,
  });
  call.isShown = silent.isShown;
  dismiss = silent.dismiss;
  return null;
}

const use = (microphone: Microphone, isLive = true) =>
  act(async () => root.render(<Call microphone={microphone} isLive={isLive} />));
const hear = async (next: number, seconds: number) => {
  level = next;
  for (let passed = 0; passed < seconds; passed += 0.25) {
    clock += 0.25;
    await act(async () => vi.advanceTimersByTime(250));
  }
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("MediaStream", class {});
  level = SILENCE;
  clock = 0;
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ADR 0109: a live microphone that gives no sound", () => {
  it("is reported after five seconds of nothing at all, until it gives sound", async () => {
    await use(new Microphone("Dead headset"));
    await hear(SILENCE, 4);
    expect(call.isShown).toBe(false);
    await hear(SILENCE, 2);
    expect(call.isShown).toBe(true);
    await hear(QUIET_ROOM, 0.25);
    expect(call.isShown).toBe(false);
  });

  it("is not a person who is quiet", async () => {
    await use(new Microphone("Laptop"));
    await hear(QUIET_ROOM, 60);
    expect(call.isShown).toBe(false);
  });

  it("is reported when the system mutes the microphone", async () => {
    const microphone = new Microphone("Headset");
    await use(microphone);
    await hear(VOICE, 5);
    microphone.muted = true;
    await hear(SILENCE, 2);
    expect(call.isShown).toBe(true);
    microphone.muted = false;
    await hear(QUIET_ROOM, 0.25);
    expect(call.isShown).toBe(false);
  });

  it("stays reported while the same microphone is opened again and goes with a mute or another pick", async () => {
    await use(new Microphone("Dead headset"));
    await hear(SILENCE, 6);
    await use(new Microphone("Dead headset"));
    expect(call.isShown).toBe(true);
    await use(new Microphone("Laptop"));
    expect(call.isShown).toBe(false);
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(true);
    await use(new Microphone("Laptop"), false);
    expect(call.isShown).toBe(false);
  });

  it("is not a microphone that cuts the pauses between words to nothing", async () => {
    await use(new Microphone("Noise gate"));
    for (let word = 0; word < 4; word += 1) {
      await hear(VOICE, 0.5);
      await hear(SILENCE, 0.5);
    }
    await hear(VOICE, 0.5);
    await hear(SILENCE, 30);
    expect(call.isShown).toBe(false);
  });

  it("stays closed once the person closed it, until the microphone worked again", async () => {
    await use(new Microphone("Headset"));
    await hear(SILENCE, 6);
    await act(async () => dismiss());
    await hear(SILENCE, 30);
    expect(call.isShown).toBe(false);
    await hear(VOICE, 1);
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(true);
  });
});
