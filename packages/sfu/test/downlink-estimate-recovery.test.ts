import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Consumer,
  ConsumerLayers,
  Router,
  WebRtcServer,
  WebRtcTransport,
} from "mediasoup/types";
import { Room } from "../config/classes/Room.js";

const LAYER_BITRATES = [90_000, 250_000, 900_000];
const AUDIO_BITRATE = 50_000;

type VideoConsumer = {
  closed: boolean;
  paused: boolean;
  producerPaused: boolean;
  kind: "audio" | "video";
  type: "simple" | "simulcast" | "svc";
  score: { score: number; producerScore: number; producerScores: number[] };
  preferredLayers?: ConsumerLayers;
  currentLayers?: ConsumerLayers;
  rtpParameters: { encodings: { scalabilityMode?: string }[] };
  observer: EventEmitter;
};

const makeCamera = (overrides: Partial<VideoConsumer> = {}): VideoConsumer => ({
  closed: false,
  paused: false,
  producerPaused: false,
  kind: "video",
  type: "simulcast",
  score: { score: 10, producerScore: 10, producerScores: [10, 10, 10] },
  preferredLayers: { spatialLayer: 2, temporalLayer: 1 },
  rtpParameters: { encodings: [{ scalabilityMode: "L3T2" }] },
  observer: new EventEmitter(),
  ...overrides,
});

const openReceiveTransport = async (options: {
  estimate: number;
  link: number;
  held?: boolean;
}) => {
  let { estimate } = options;
  let held = options.held ?? true;
  let pinnedAt: number | null = null;
  const caps: number[] = [];
  const consumers: VideoConsumer[] = [];
  const observer = new EventEmitter();
  const layerWithin = (budget: number): ConsumerLayers | undefined => {
    const affordable = LAYER_BITRATES.filter((bitrate) => bitrate <= budget);
    return affordable.length === 0
      ? undefined
      : { spatialLayer: affordable.length - 1, temporalLayer: 1 };
  };
  const allocate = () => {
    for (const consumer of consumers) {
      if (consumer.type === "simple") continue;
      const sending = consumer.score.producerScores.some((score) => score > 0);
      consumer.currentLayers =
        sending && !consumer.paused && !consumer.producerPaused
          ? layerWithin(estimate - AUDIO_BITRATE)
          : undefined;
    }
  };
  const transport = {
    id: "receive-transport",
    closed: false,
    iceState: "completed",
    dtlsState: "connected",
    observer,
    getStats: vi.fn(async () => [{ availableOutgoingBitrate: estimate }]),
    setMaxOutgoingBitrate: vi.fn(async (cap: number) => {
      const raised = caps.length > 0 && (cap === 0 || cap > (caps.at(-1) ?? 0));
      caps.push(cap);
      if (cap !== 0 && cap <= estimate) {
        pinnedAt = Date.now();
        return;
      }
      if (pinnedAt !== null && Date.now() - pinnedAt >= 500) held = false;
      pinnedAt = null;
      if (raised && !held) {
        const probe = Math.min(
          options.link,
          cap === 0 ? options.link : cap * 0.9,
        );
        setTimeout(() => {
          estimate = Math.max(estimate, probe);
          allocate();
        }, 150);
      }
    }),
  };
  const router = {
    createWebRtcTransport: vi.fn(
      async () => transport as unknown as WebRtcTransport,
    ),
  } as unknown as Router;
  const room = new Room({
    id: "room",
    router,
    webRtcServer: { id: "webrtc-server" } as WebRtcServer,
    clientId: "client",
    workerPid: null,
  });
  await room.createWebRtcTransport("consumer");

  return {
    transport,
    caps,
    receive: (...added: VideoConsumer[]) => {
      consumers.push(...added);
      allocate();
      for (const consumer of added) {
        observer.emit("newconsumer", consumer as unknown as Consumer);
      }
    },
    setEstimate: (next: number) => {
      estimate = next;
      allocate();
    },
    close: () => {
      transport.closed = true;
      observer.emit("close");
    },
  };
};

describe("a receive transport whose bandwidth estimate is stuck", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("brings back a camera that the estimate has no room for", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 5_000_000,
    });
    const camera = makeCamera();
    receiver.receive(camera);

    await vi.advanceTimersByTimeAsync(5_000);

    expect(camera.currentLayers).toBeDefined();
  });

  it("sharpens a camera that stays small while the estimate stands still", async () => {
    const receiver = await openReceiveTransport({
      estimate: 200_000,
      link: 5_000_000,
    });
    const camera = makeCamera();
    receiver.receive(camera);
    expect(camera.currentLayers?.spatialLayer).toBe(0);

    await vi.advanceTimersByTimeAsync(12_000);

    expect(camera.currentLayers?.spatialLayer).toBe(2);
  });

  it("sharpens a camera sent as one stream with several layers", async () => {
    const receiver = await openReceiveTransport({
      estimate: 200_000,
      link: 5_000_000,
    });
    const camera = makeCamera({
      type: "svc",
      score: { score: 10, producerScore: 10, producerScores: [10] },
      preferredLayers: { spatialLayer: 1, temporalLayer: 0 },
      rtpParameters: { encodings: [{ scalabilityMode: "L2T1" }] },
    });
    receiver.receive(camera);

    await vi.advanceTimersByTimeAsync(12_000);

    expect(camera.currentLayers?.spatialLayer).toBeGreaterThanOrEqual(1);
  });

  it("asks a slow link for no more than twice what it last carried", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 90_000,
    });
    receiver.receive(makeCamera());

    await vi.advanceTimersByTimeAsync(30_000);

    expect(receiver.caps.length).toBeGreaterThan(0);
    expect(receiver.caps).not.toContain(0);
    expect(Math.max(...receiver.caps)).toBeLessThanOrEqual(180_000);
  });

  it("takes the limit off again once the link has shown its room", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 5_000_000,
    });
    receiver.receive(
      makeCamera({ preferredLayers: { spatialLayer: 0, temporalLayer: 1 } }),
    );

    await vi.advanceTimersByTimeAsync(15_000);

    expect(receiver.caps.at(-1)).toBe(0);
  });

  it("leaves a small camera alone while the estimate still moves", async () => {
    const receiver = await openReceiveTransport({
      estimate: 200_000,
      link: 250_000,
      held: false,
    });
    receiver.receive(makeCamera());

    for (let second = 0; second < 30; second += 1) {
      receiver.setEstimate(second % 2 === 0 ? 190_000 : 200_000);
      await vi.advanceTimersByTimeAsync(1_000);
    }

    expect(receiver.caps).toEqual([]);
  });

  it.each([
    ["arrives as wanted", {}],
    ["is paused by the listener", { paused: true }],
    ["is switched off", { producerPaused: true }],
    [
      "sends nothing",
      { score: { score: 0, producerScore: 0, producerScores: [0, 0, 0] } },
    ],
    ["has no layers to choose from", { type: "simple" as const }],
  ])("does nothing when the camera %s", async (_case, overrides) => {
    const healthy = Object.keys(overrides).length === 0;
    const receiver = await openReceiveTransport({
      estimate: healthy ? 3_000_000 : 71_000,
      link: 5_000_000,
    });
    receiver.receive(makeCamera(overrides));

    await vi.advanceTimersByTimeAsync(30_000);

    expect(receiver.transport.setMaxOutgoingBitrate).not.toHaveBeenCalled();
    expect(receiver.transport.getStats).not.toHaveBeenCalled();
  });

  it("waits while the listener is offline", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 5_000_000,
    });
    receiver.transport.iceState = "disconnected";
    receiver.receive(makeCamera());

    await vi.advanceTimersByTimeAsync(30_000);

    expect(receiver.caps).toEqual([]);
  });

  it("stops with the transport", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 71_000,
    });
    receiver.receive(makeCamera());
    await vi.advanceTimersByTimeAsync(5_000);
    receiver.close();
    await vi.advanceTimersByTimeAsync(2_000);
    const asked = receiver.caps.length;

    await vi.advanceTimersByTimeAsync(30_000);

    expect(receiver.caps).toHaveLength(asked);
    expect(vi.getTimerCount()).toBe(0);
  });
});
