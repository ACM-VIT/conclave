// @vitest-environment happy-dom
import type { Producer, Transport } from "mediasoup-client/types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWeakUplinkCamera } from "../src/app/hooks/useWeakUplinkCamera";

type Link = {
  estimateKbps: number | null;
  rttMs: number;
  speechLoss: number;
  reporting: boolean;
};

const OPEN: Link = { estimateKbps: 3_000, rttMs: 20, speechLoss: 0, reporting: true };
const STARVED: Link = { estimateKbps: 30, rttMs: 1_200, speechLoss: 0.4, reporting: true };
const STARVED_WITHOUT_CAMERA: Link = { ...STARVED, rttMs: 700, speechLoss: 0.05 };

const fakeCamera = (id: string) => {
  const camera = {
    id,
    closed: false,
    paused: false,
    pause: () => {
      camera.paused = true;
    },
    resume: () => {
      camera.paused = false;
    },
  };
  return camera;
};

const mountCall = async (start: Link = OPEN) => {
  let withCamera = start;
  let withoutCamera = start;
  let responses = 0;
  let reportAt = 0;
  const transport = {
    closed: false,
    getStats: async () => {
      const link = videoProducerRef.current?.paused ? withoutCamera : withCamera;
      responses += 1;
      if (link.reporting) reportAt = Date.now();
      return new Map<string, object>([
        [
          "pair",
          {
            type: "candidate-pair",
            nominated: true,
            responsesReceived: responses,
            currentRoundTripTime: link.rttMs / 1000,
            ...(link.estimateKbps === null
              ? {}
              : { availableOutgoingBitrate: link.estimateKbps * 1000 }),
          },
        ],
        [
          "speech",
          {
            type: "remote-inbound-rtp",
            kind: "audio",
            timestamp: reportAt,
            fractionLost: link.speechLoss,
            roundTripTime: link.rttMs / 1000,
          },
        ],
        [
          "stopped-layer",
          {
            type: "remote-inbound-rtp",
            kind: "video",
            timestamp: 1,
            fractionLost: 1,
            roundTripTime: 9,
          },
        ],
      ]);
    },
  };
  const producerTransportRef = { current: transport as unknown as Transport };
  const videoProducerRef = {
    current: fakeCamera("camera-1") as ReturnType<typeof fakeCamera> | null,
  };
  const onPause = vi.fn();
  let heldBack = false;
  let props = { enabled: true, isCameraOff: false };
  function Call() {
    heldBack = useWeakUplinkCamera({
      ...props,
      producerTransportRef,
      videoProducerRef: videoProducerRef as unknown as React.RefObject<Producer | null>,
      onPause,
    });
    return null;
  }
  const root: Root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Call />));

  const pass = async (seconds: number) => {
    for (let second = 0; second < seconds; second += 1) {
      await act(() => vi.advanceTimersByTimeAsync(1_000));
    }
  };
  return {
    pass,
    onPause,
    become: (next: Link, cameraPaused = next) => {
      withCamera = next;
      withoutCamera = cameraPaused;
    },
    camera: () => videoProducerRef.current!,
    replaceCamera: (id: string) => {
      videoProducerRef.current = fakeCamera(id);
    },
    othersCannotSee: () => heldBack,
    set: async (next: Partial<typeof props>) => {
      props = { ...props, ...next };
      await act(async () => root.render(<Call />));
    },
    secondsUntil: async (condition: () => boolean, limit: number) => {
      for (let second = 0; second < limit; second += 1) {
        if (condition()) return second;
        await pass(1);
      }
      return condition() ? limit : Number.POSITIVE_INFINITY;
    },
    lastPausedSecond: async (within: number) => {
      let last = 0;
      for (let second = 1; second <= within; second += 1) {
        await pass(1);
        if (videoProducerRef.current?.paused) last = second;
      }
      return last;
    },
    unmount: () => act(async () => root.unmount()),
  };
};

let call: Awaited<ReturnType<typeof mountCall>>;
const pausedCall = async () => {
  call = await mountCall();
  await call.pass(10);
  call.become(STARVED, STARVED_WITHOUT_CAMERA);
  await call.secondsUntil(() => call.camera().paused, 10);
  expect(call.camera().paused).toBe(true);
  return call;
};

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.spyOn(console, "info").mockImplementation(() => {});
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await call.unmount();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the camera on an upload too weak for speech", () => {
  it("pauses within a few seconds and tells the person", async () => {
    call = await mountCall();
    await call.pass(10);
    call.become(STARVED);

    expect(await call.secondsUntil(() => call.camera().paused, 20)).toBeLessThanOrEqual(4);
    expect(call.othersCannotSee()).toBe(true);
    expect(call.onPause).toHaveBeenCalledTimes(1);
  });

  it("is left alone on an open link", async () => {
    call = await mountCall();
    const pause = vi.spyOn(call.camera(), "pause");
    const resume = vi.spyOn(call.camera(), "resume");
    await call.pass(120);

    expect(pause).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    expect(call.othersCannotSee()).toBe(false);
  });

  it.each<[string, Link]>([
    ["speech still arrives", { ...STARVED, rttMs: 60, speechLoss: 0.01 }],
    ["there is room and only speech is lost", { ...STARVED, estimateKbps: 600 }],
    ["the browser gives no estimate", { ...STARVED, estimateKbps: null }],
    ["the reports of lost speech are old", { ...STARVED, rttMs: 20, reporting: false }],
  ])("keeps sending when %s", async (_name, link) => {
    call = await mountCall();
    await call.pass(10);
    call.become(link);
    await call.pass(60);

    expect(call.onPause).not.toHaveBeenCalled();
  });

  it("keeps sending on a slow but steady link with little room", async () => {
    const steady = { ...OPEN, rttMs: 450 };
    call = await mountCall(steady);
    await call.pass(10);
    call.become({ ...steady, estimateKbps: 50, rttMs: 520 });
    await call.pass(60);

    expect(call.onPause).not.toHaveBeenCalled();
  });

  it("comes back for good within 10 s of the link recovering", async () => {
    await pausedCall();
    await call.pass(30);
    call.become(OPEN);

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(10);
    expect(call.othersCannotSee()).toBe(false);
  });

  it("comes back as fast while the estimate is still climbing", async () => {
    await pausedCall();
    await call.pass(30);
    call.become({ ...OPEN, estimateKbps: 45 });

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(10);
    expect(call.othersCannotSee()).toBe(false);
  });

  it("keeps the notice when a returning camera breaks speech only after some seconds", async () => {
    await pausedCall();
    call.become({ ...STARVED_WITHOUT_CAMERA, estimateKbps: 45 });
    await call.secondsUntil(() => !call.camera().paused, 10);
    await call.pass(8);
    expect(call.othersCannotSee()).toBe(true);
    call.become(STARVED);

    expect(await call.secondsUntil(() => call.camera().paused, 5)).toBe(1);
    expect(call.othersCannotSee()).toBe(true);
  });

  it("clears the notice as soon as the camera has more room than a weak link gives", async () => {
    await pausedCall();
    call.become({ ...OPEN, estimateKbps: 45 });
    expect(await call.secondsUntil(() => !call.camera().paused, 10)).toBeLessThanOrEqual(8);
    expect(call.othersCannotSee()).toBe(true);
    call.become({ ...OPEN, estimateKbps: 100 });

    expect(await call.secondsUntil(() => !call.othersCannotSee(), 10)).toBe(1);
  });

  it.each([280, 450, 700])("returns on a link whose normal round trip is %d ms", async (rttMs) => {
    call = await mountCall({ ...OPEN, rttMs });
    await call.pass(10);
    call.become({ ...STARVED, rttMs: rttMs + 1_200 });
    expect(await call.secondsUntil(() => call.camera().paused, 10)).toBeLessThanOrEqual(4);
    await call.pass(20);
    call.become({ ...OPEN, estimateKbps: 50, rttMs });

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(10);
    expect(call.othersCannotSee()).toBe(false);
  });

  it.each<[string, Partial<Link>]>([
    ["a much longer round trip", { rttMs: 620 }],
    ["steady loss of speech packets", { speechLoss: 0.14 }],
  ])("settles on a link that keeps little room and %s", async (_name, change) => {
    await pausedCall();
    await call.pass(20);
    call.become({ ...OPEN, estimateKbps: 50, ...change });

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(10);
    expect(call.othersCannotSee()).toBe(false);
  });

  it("keeps trying however bad the readings are, and stays quiet between tries", async () => {
    await pausedCall();
    const sending: number[] = [];
    for (let second = 0; second < 120; second += 1) {
      await call.pass(1);
      if (!call.camera().paused) sending.push(second);
      expect(call.othersCannotSee()).toBe(true);
    }
    const waits = sending.slice(1).map((second, index) => second - sending[index]!);
    expect(sending[0]).toBeLessThanOrEqual(8);
    expect(Math.max(...waits)).toBeLessThanOrEqual(9);
    expect(sending.length).toBeLessThan(40);
  });

  it("holds back a camera that something else starts while it is paused", async () => {
    await pausedCall();
    call.replaceCamera("camera-2");
    await call.pass(1);

    expect(call.camera()).toMatchObject({ id: "camera-2", paused: true });
  });

  it("stays paused while the call reconnects", async () => {
    await pausedCall();
    await call.set({ enabled: false });
    await call.pass(5);

    expect(call.camera().paused).toBe(true);
    expect(call.othersCannotSee()).toBe(true);
  });

  it("starts afresh once the person turns the camera off", async () => {
    await pausedCall();
    await call.set({ isCameraOff: true });
    expect(call.othersCannotSee()).toBe(false);

    call.become(OPEN);
    call.replaceCamera("camera-2");
    await call.set({ isCameraOff: false });
    await call.pass(5);
    expect(call.camera().paused).toBe(false);
    expect(call.othersCannotSee()).toBe(false);
  });
});
