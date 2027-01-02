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

let isInterrupted: boolean;
let contexts: Context[];

class Microphone extends EventTarget {
  readyState = "live";
  enabled = true;
  muted = false;
  constructor(readonly label: string, readonly deviceId = label) {
    super();
  }
  clone() {
    return new Microphone(this.label, this.deviceId);
  }
  getSettings() {
    return { deviceId: this.deviceId };
  }
  stop() {
    this.readyState = "ended";
  }
}

class Context extends EventTarget {
  state = "suspended";
  sampleRate = 48_000;
  constructor() {
    super();
    contexts.push(this);
  }
  get currentTime() {
    return clock;
  }
  createAnalyser() {
    return { fftSize: 0, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(level) };
  }
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
  setState(state: string) {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
  resume = async () => {
    if (!isInterrupted) this.setState("running");
  };
  close = async () => this.setState("closed");
}

const call = { isShown: false };

function Call({ microphone, isMuted, isInCall }: { microphone: Microphone; isMuted: boolean; isInCall: boolean }) {
  const silent = useSilentMicrophone({
    isMuted,
    isInCall,
    localStream: { getAudioTracks: () => [microphone] } as unknown as MediaStream,
  });
  call.isShown = silent.isShown;
  dismiss = silent.dismiss;
  return null;
}

const use = (microphone: Microphone, { isMuted = false, isInCall = true } = {}) =>
  act(async () => root.render(<Call microphone={microphone} isMuted={isMuted} isInCall={isInCall} />));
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
  isInterrupted = false;
  contexts = [];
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
    await use(new Microphone("Laptop"), { isMuted: true });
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
    await hear(SILENCE, 31);
    expect(call.isShown).toBe(true);

    await hear(VOICE, 1);
    await hear(SILENCE, 90);
    expect(call.isShown).toBe(false);
  });

  it("is reported although its own button muted it for three coughs before", async () => {
    await use(new Microphone("Headset with a button"));
    for (let cough = 0; cough < 3; cough += 1) {
      await hear(VOICE, 20);
      await hear(SILENCE, 2);
    }
    await hear(VOICE, 20);
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(true);
  });

  it("is reported although another microphone without a name cuts its pauses", async () => {
    await use(new Microphone("", "gate"));
    for (let word = 0; word < 4; word += 1) {
      await hear(VOICE, 0.5);
      await hear(SILENCE, 0.5);
    }
    await use(new Microphone("", "dead"));
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(true);
  });

  it.each([
    ["the microphone comes back", (microphone: Microphone) => microphone.dispatchEvent(new Event("unmute"))],
    ["the browser lets the page play sound again", () => contexts.at(-1)!.setState("suspended")],
  ])("is listened to again after a phone call, when %s", async (_, end) => {
    const microphone = new Microphone("iPhone");
    await use(microphone);
    await hear(VOICE, 5);
    isInterrupted = true;
    microphone.muted = true;
    contexts.at(-1)!.setState("interrupted");
    await hear(SILENCE, 3);
    expect(call.isShown).toBe(true);

    isInterrupted = false;
    microphone.muted = false;
    await act(async () => end(microphone));
    await hear(QUIET_ROOM, 0.5);
    expect(call.isShown).toBe(false);
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(true);
  });

  it("is not claimed when the browser no longer lets the page listen", async () => {
    const microphone = new Microphone("iPad");
    await use(microphone);
    isInterrupted = true;
    microphone.muted = true;
    contexts.at(-1)!.setState("interrupted");
    await hear(SILENCE, 3);
    expect(call.isShown).toBe(true);
    microphone.muted = false;
    await hear(SILENCE, 3);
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

  it("stays closed for that microphone alone, also when it is opened again or the connection drops", async () => {
    await use(new Microphone("First dead headset"));
    await hear(SILENCE, 6);
    await act(async () => dismiss());
    await use(new Microphone("First dead headset"));
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(false);
    await use(new Microphone("First dead headset"), { isInCall: false });
    await use(new Microphone("First dead headset"));
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(false);
    await use(new Microphone("Second dead headset"));
    await hear(SILENCE, 6);
    expect(call.isShown).toBe(true);
  });
});
