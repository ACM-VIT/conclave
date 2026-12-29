// @vitest-environment happy-dom
import type { Producer, Transport } from "mediasoup-client/types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWeakUplinkCamera } from "../src/app/hooks/useWeakUplinkCamera";
import type { ConnectionState } from "../src/app/lib/types";

type Link = {
  estimateKbps: number | null;
  rttMs: number;
  speechResends: number;
  reporting: boolean;
};

const OPEN: Link = { estimateKbps: 3_000, rttMs: 20, speechResends: 0, reporting: true };
const STARVED: Link = { estimateKbps: 30, rttMs: 1_200, speechResends: 45, reporting: true };
const STARVED_WITHOUT_CAMERA: Link = { ...STARVED, rttMs: 700, speechResends: 3 };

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
  let pairId = "pair-1";
  const retiredPairs = new Map<string, object>();
  const makeTransport = () => {
    let checks = 0;
    let responses = 0;
    let reportAt = 0;
    let resends = 0;
    return {
      closed: false,
      getStats: async () => {
        const link = videoProducerRef.current?.paused ? withoutCamera : withCamera;
        if (checks % 3 === 0) responses += 1;
        checks += 1;
        resends += link.speechResends;
        if (link.reporting) reportAt = Date.now();
        return new Map<string, object>([
          ["transport", { type: "transport", selectedCandidatePairId: pairId }],
          ...retiredPairs,
          [
            pairId,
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
              roundTripTime: link.reporting ? link.rttMs / 1000 : 9,
            },
          ],
          [
            "sent-speech",
            {
              type: "outbound-rtp",
              kind: "audio",
              timestamp: Date.now(),
              retransmittedPacketsSent: resends,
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
  };
  const producerTransportRef = { current: makeTransport() as unknown as Transport };
  const videoProducerRef = {
    current: fakeCamera("camera-1") as ReturnType<typeof fakeCamera> | null,
  };
  const onPause = vi.fn();
  let heldBack = false;
  const onHeldBackChange = (next: boolean) => {
    heldBack = next;
  };
  let props = { connectionState: "joined" as ConnectionState, isCameraOff: false };
  function Call() {
    useWeakUplinkCamera({
      ...props,
      producerTransportRef,
      videoProducerRef: videoProducerRef as unknown as React.RefObject<Producer | null>,
      onPause,
      onHeldBackChange,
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
    restartIce: async () => {
      const report = await producerTransportRef.current.getStats();
      retiredPairs.set(pairId, { ...report.get(pairId), currentRoundTripTime: 1.8 });
      pairId = "pair-2";
    },
    rebuildTransport: () => {
      producerTransportRef.current = makeTransport() as unknown as Transport;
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

  it("pauses when speech broke up only at the start of the weak spell", async () => {
    call = await mountCall();
    await call.pass(10);
    call.become(STARVED);
    await call.pass(1);
    call.become({ ...OPEN, estimateKbps: 40 });

    expect(await call.secondsUntil(() => call.camera().paused, 10)).toBeLessThanOrEqual(2);
  });

  it("pauses when the link is weak from the first second and the round trip grows", async () => {
    const weak = { ...STARVED, rttMs: 120, speechResends: 3 };
    call = await mountCall(weak);
    await call.pass(10);
    expect(call.camera().paused).toBe(false);
    for (let rttMs = 200; rttMs <= 700; rttMs += 100) {
      call.become({ ...weak, rttMs });
      await call.pass(1);
    }

    expect(call.camera().paused).toBe(true);
  });

  it("keeps sending on a slower link after one that was as fast as a local network", async () => {
    call = await mountCall({ ...OPEN, rttMs: 0 });
    await call.pass(10);
    const slower = { ...OPEN, rttMs: 450 };
    call.become(slower);
    await call.pass(600);
    call.become({ ...slower, estimateKbps: 50 });

    expect(await call.lastPausedSecond(10)).toBe(0);
  });

  it("returns after the connection moved to a better path", async () => {
    await pausedCall();
    await call.restartIce();
    call.become(OPEN);

    expect(await call.secondsUntil(() => !call.othersCannotSee(), 30)).toBeLessThanOrEqual(12);
    expect(call.camera().paused).toBe(false);
  });

  it("tells the person nothing about the last room in the next one", async () => {
    await pausedCall();
    await call.set({ connectionState: "disconnected" });
    expect(call.othersCannotSee()).toBe(false);

    call.replaceCamera("camera-2");
    call.rebuildTransport();
    call.become(OPEN);
    await call.set({ connectionState: "joined" });
    expect(await call.lastPausedSecond(20)).toBe(0);
    expect(call.othersCannotSee()).toBe(false);
  });

  it("stays held back while failed reconnect attempts are retried", async () => {
    await pausedCall();
    const states: ConnectionState[] = ["reconnecting", "connecting", "error", "reconnecting"];
    for (const connectionState of states) {
      await call.set({ connectionState });
      expect(call.othersCannotSee()).toBe(true);
    }
    call.replaceCamera("camera-2");
    call.rebuildTransport();
    await call.set({ connectionState: "joined" });
    await call.pass(1);

    expect(call.camera().paused).toBe(true);
    expect(call.othersCannotSee()).toBe(true);
  });

  it("does not judge a new connection by the estimate of the last one", async () => {
    call = await mountCall();
    await call.pass(10);
    call.become({ ...OPEN, estimateKbps: 50 });
    await call.pass(3);
    call.rebuildTransport();
    call.become({ ...OPEN, estimateKbps: null, rttMs: 600 });

    expect(await call.lastPausedSecond(10)).toBe(0);
  });

  it("does not take a new connection without an estimate for one with room", async () => {
    await pausedCall();
    call.rebuildTransport();
    call.become({ ...OPEN, estimateKbps: null });
    await call.secondsUntil(() => !call.camera().paused, 15);
    await call.pass(5);

    expect(call.camera().paused).toBe(false);
    expect(call.othersCannotSee()).toBe(true);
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
    ["speech still arrives", { ...STARVED, rttMs: 60, speechResends: 1 }],
    ["there is room and speech is still lost", { ...STARVED, estimateKbps: 600 }],
    ["the only bad report is an old one", { ...OPEN, estimateKbps: 40, reporting: false }],
    ["a few lost speech packets are sent again", { ...STARVED, rttMs: 60, speechResends: 10 }],
  ])("keeps sending when %s", async (_name, link) => {
    call = await mountCall();
    await call.pass(10);
    call.become(link);
    await call.pass(60);

    expect(call.onPause).not.toHaveBeenCalled();
  });

  it("keeps sending in a browser that never gives an estimate", async () => {
    call = await mountCall({ ...OPEN, estimateKbps: null });
    await call.pass(10);
    call.become({ ...STARVED, estimateKbps: null });
    await call.pass(60);

    expect(call.onPause).not.toHaveBeenCalled();
  });

  it("does not take a missing estimate for room", async () => {
    await pausedCall();
    call.become({ ...OPEN, estimateKbps: null });
    await call.secondsUntil(() => !call.camera().paused, 10);
    await call.pass(5);

    expect(call.camera().paused).toBe(false);
    expect(call.othersCannotSee()).toBe(true);
  });

  it("keeps sending on a slow but steady link with little room", async () => {
    const steady = { ...OPEN, rttMs: 450 };
    call = await mountCall(steady);
    await call.pass(10);
    call.become({ ...steady, estimateKbps: 50, rttMs: 520 });
    await call.pass(60);

    expect(call.onPause).not.toHaveBeenCalled();
  });

  it("waits with the next try until speech is clear, but never longer than 10 s", async () => {
    await pausedCall();
    call.become({ ...STARVED_WITHOUT_CAMERA, speechResends: 45 });
    await call.pass(7);
    expect(call.camera().paused).toBe(true);
    call.become({ ...OPEN, estimateKbps: 45 });
    expect(await call.secondsUntil(() => !call.camera().paused, 10)).toBe(1);

    call.become({ ...STARVED, speechResends: 45 });
    await call.secondsUntil(() => call.camera().paused, 5);
    const wait = await call.secondsUntil(() => !call.camera().paused, 30);
    expect(wait).toBeGreaterThan(6);
    expect(wait).toBeLessThanOrEqual(10);
  });

  it("gets used to a link that became slower during the call", async () => {
    call = await mountCall();
    await call.pass(10);
    call.become({ ...OPEN, rttMs: 450 });
    await call.pass(240);
    call.become({ ...OPEN, estimateKbps: 50, rttMs: 520 });
    await call.pass(60);

    expect(call.onPause).not.toHaveBeenCalled();
  });

  it("pauses again when only the round trip shows that the camera does harm", async () => {
    await pausedCall();
    await call.pass(1);
    const slowed = { ...OPEN, estimateKbps: 45, rttMs: 800 };
    call.become(slowed, { ...slowed, rttMs: 100 });
    await call.secondsUntil(() => !call.camera().paused, 10);

    expect(await call.secondsUntil(() => call.camera().paused, 5)).toBe(1);
  });

  it("sends for good within 6 s of the link recovering", async () => {
    await pausedCall();
    await call.pass(30);
    call.become(OPEN);

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(6);
    expect(call.othersCannotSee()).toBe(false);
  });

  it("comes back as fast while the estimate is still climbing", async () => {
    await pausedCall();
    await call.pass(30);
    call.become({ ...OPEN, estimateKbps: 45 });

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(6);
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
    expect(await call.secondsUntil(() => !call.camera().paused, 10)).toBeLessThanOrEqual(6);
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

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(6);
    expect(call.othersCannotSee()).toBe(false);
  });

  it.each<[string, Partial<Link>]>([
    ["a much longer round trip", { rttMs: 620 }],
    ["steady loss of speech packets", { speechResends: 8 }],
  ])("settles on a link that keeps little room and %s", async (_name, change) => {
    await pausedCall();
    await call.pass(20);
    call.become({ ...OPEN, estimateKbps: 50, ...change });

    expect(await call.lastPausedSecond(120)).toBeLessThanOrEqual(6);
    expect(call.othersCannotSee()).toBe(false);
  });

  it("does not let a high estimate outweigh speech that still breaks up", async () => {
    await pausedCall();
    call.become({ ...STARVED, estimateKbps: 600 });
    let secondsSending = 0;
    for (let second = 0; second < 60; second += 1) {
      await call.pass(1);
      if (!call.camera().paused) secondsSending += 1;
      expect(call.othersCannotSee()).toBe(true);
    }

    expect(secondsSending).toBeLessThanOrEqual(12);
  });

  it("does not take speech that keeps breaking up for normal", async () => {
    await pausedCall();
    call.become({ ...STARVED_WITHOUT_CAMERA, speechResends: 45 });
    for (let second = 0; second < 120; second += 1) {
      await call.pass(1);
      expect(call.othersCannotSee()).toBe(true);
    }
    call.become({ ...OPEN, estimateKbps: 45 });

    expect(await call.lastPausedSecond(60)).toBeLessThanOrEqual(6);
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
    expect(sending[0]).toBeLessThanOrEqual(6);
    expect(Math.max(...waits)).toBeLessThanOrEqual(7);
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
    await call.set({ connectionState: "reconnecting" });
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
