import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConsumerLayers,
  Producer,
  Router,
  WebRtcServer,
  WebRtcTransport,
} from "mediasoup/types";
import { Room } from "../config/classes/Room.js";
import { MAX_ASK_INTERVAL_MS } from "../server/downlinkEstimateRecovery.js";

const LAYERS = [
  { spatialLayer: 0, temporalLayer: 1, bitrate: 90_000 },
  { spatialLayer: 1, temporalLayer: 1, bitrate: 250_000 },
  { spatialLayer: 2, temporalLayer: 0, bitrate: 600_000 },
  { spatialLayer: 2, temporalLayer: 1, bitrate: 900_000 },
];
const AUDIO_BITRATE = 50_000;

type VideoConsumer = {
  producerId: string;
  closed: boolean;
  paused: boolean;
  producerPaused: boolean;
  kind: "audio" | "video";
  type: "simple" | "simulcast" | "svc";
  score: { score: number; producerScore: number; producerScores: number[] };
  preferredLayers?: ConsumerLayers;
  currentLayers?: ConsumerLayers;
  producerStats: () => Promise<object[]>;
  observer: EventEmitter;
};

const RIDS = ["small", "medium", "large"];

const measuring =
  (large: Record<string, number>, smaller = large) =>
  async () => [
    { type: "codec" },
    ...RIDS.map((rid, stream) => ({
      type: "inbound-rtp",
      ssrc: 1_000 + stream,
      rid,
      recvBitrateByLayer: rid === "large" ? large : smaller,
    })),
  ];

const producerOf = (camera: VideoConsumer) =>
  ({
    id: camera.producerId,
    rtpParameters: {
      encodings: RIDS.slice(0, camera.score.producerScores.length).map(
        (rid) => ({ rid }),
      ),
    },
    getStats: camera.producerStats,
  }) as unknown as Producer;

const makeCamera = (overrides: Partial<VideoConsumer> = {}): VideoConsumer => ({
  producerId: randomUUID(),
  closed: false,
  paused: false,
  producerPaused: false,
  kind: "video",
  type: "simulcast",
  score: { score: 10, producerScore: 10, producerScores: [10, 10, 10] },
  preferredLayers: { spatialLayer: 2, temporalLayer: 1 },
  producerStats: measuring({ "0.0": 600_000, "0.1": 900_000 }, { "0.0": 90_000 }),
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
  const heldAtMs: number[] = [];
  const consumers: VideoConsumer[] = [];
  const observer = new EventEmitter();
  const layerWithin = (budget: number): ConsumerLayers | undefined => {
    const best = LAYERS.filter(({ bitrate }) => bitrate <= budget).at(-1);
    return (
      best && {
        spatialLayer: best.spatialLayer,
        temporalLayer: best.temporalLayer,
      }
    );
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
    getStats: vi.fn(async () => [
      { type: "tuple" },
      { type: "transport", availableOutgoingBitrate: estimate },
    ]),
    setMaxOutgoingBitrate: vi.fn(async (cap: number) => {
      const raised = caps.length > 0 && (cap === 0 || cap > (caps.at(-1) ?? 0));
      caps.push(cap);
      if (cap !== 0 && cap <= estimate) {
        pinnedAt = Date.now();
        heldAtMs.push(pinnedAt);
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
  vi.spyOn(room, "getActiveProducerById").mockImplementation((producerId) => {
    const camera = consumers.find((consumer) => consumer.producerId === producerId);
    return camera ? producerOf(camera) : null;
  });
  await room.createWebRtcTransport("consumer");

  return {
    transport,
    caps,
    heldAtMs,
    replace: (previous: VideoConsumer, next: VideoConsumer) => {
      consumers.splice(consumers.indexOf(previous), 1, next);
      allocate();
      observer.emit("newconsumer", next);
      previous.closed = true;
      previous.observer.emit("close");
    },
    receive: (...added: VideoConsumer[]) => {
      consumers.push(...added);
      allocate();
      for (const consumer of added) {
        observer.emit("newconsumer", consumer);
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
      producerStats: measuring({ "0.0": 90_000, "1.0": 250_000 }),
    });
    receiver.receive(camera);

    await vi.advanceTimersByTimeAsync(12_000);

    expect(camera.currentLayers?.spatialLayer).toBeGreaterThanOrEqual(1);
  });

  it("smooths a full size camera that stays at half its frame rate", async () => {
    const receiver = await openReceiveTransport({
      estimate: 700_000,
      link: 5_000_000,
    });
    const camera = makeCamera();
    receiver.receive(camera);
    expect(camera.currentLayers).toEqual({ spatialLayer: 2, temporalLayer: 0 });

    await vi.advanceTimersByTimeAsync(12_000);

    expect(camera.currentLayers).toEqual({ spatialLayer: 2, temporalLayer: 1 });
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

  it("asks less and less often while a link stays too slow", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 71_000,
    });
    receiver.receive(makeCamera());

    await vi.advanceTimersByTimeAsync(10 * 60_000);

    const waits = receiver.heldAtMs
      .slice(1)
      .map((atMs, index) => atMs - receiver.heldAtMs[index]);
    expect(waits.length).toBeGreaterThan(10);
    expect(waits[0]).toBeLessThan(waits[1]);
    expect(Math.min(...waits.slice(2))).toBeGreaterThanOrEqual(
      MAX_ASK_INTERVAL_MS,
    );
  });

  it.each([
    ["a fast link", 5_000_000],
    ["a link with just enough room", 400_000],
  ])(
    "takes the limit off once the camera is back on %s",
    async (_case, link) => {
      const receiver = await openReceiveTransport({ estimate: 71_000, link });
      const camera = makeCamera({
        preferredLayers: { spatialLayer: 0, temporalLayer: 1 },
      });
      receiver.receive(camera);

      await vi.advanceTimersByTimeAsync(15_000);

      expect(camera.currentLayers?.spatialLayer).toBeGreaterThanOrEqual(0);
      expect(receiver.caps.at(-1)).toBe(0);
    },
  );

  it("takes the limit off when the listener drops out while it is held", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 5_000_000,
    });
    const camera = makeCamera();
    receiver.receive(camera);
    await vi.advanceTimersByTimeAsync(1_600);
    expect(receiver.heldAtMs).toHaveLength(1);
    receiver.transport.iceState = "disconnected";
    receiver.transport.getStats.mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(receiver.caps).toHaveLength(1);

    receiver.transport.iceState = "completed";
    await vi.advanceTimersByTimeAsync(15_000);

    expect(camera.currentLayers?.spatialLayer).toBe(2);
    expect(receiver.caps.at(-1)).toBe(0);
  });

  it("follows a camera that is handed over to a new consumer", async () => {
    const receiver = await openReceiveTransport({
      estimate: 71_000,
      link: 5_000_000,
    });
    const previous = makeCamera();
    const next = makeCamera();
    receiver.receive(previous);
    receiver.replace(previous, next);

    await vi.advanceTimersByTimeAsync(15_000);

    expect(next.currentLayers?.spatialLayer).toBe(2);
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
    ["every camera arrives as wanted", 3_000_000, [makeCamera()]],
    [
      "the listener only wants a small picture",
      200_000,
      [makeCamera({ preferredLayers: { spatialLayer: 0, temporalLayer: 1 } })],
    ],
    ["the listener hides every camera", 71_000, [makeCamera({ paused: true })]],
    [
      "the sender switches the camera off",
      71_000,
      [makeCamera({ producerPaused: true })],
    ],
    [
      "the sender stops sending without saying so",
      71_000,
      [
        makeCamera({
          score: { score: 0, producerScore: 0, producerScores: [0, 0, 0] },
        }),
      ],
    ],
    [
      "the sender only sends the small picture",
      200_000,
      [
        makeCamera({
          score: { score: 10, producerScore: 10, producerScores: [10, 0, 0] },
        }),
      ],
    ],
    [
      "the sender never sends the frame rate it declared",
      3_000_000,
      [
        makeCamera({
          preferredLayers: { spatialLayer: 2, temporalLayer: 2 },
          producerStats: measuring(
            { "0.0": 600_000, "0.1": 900_000, "0.2": 0 },
            { "0.0": 90_000, "0.1": 120_000, "0.2": 150_000 },
          ),
        }),
      ],
    ],
    [
      "one stream leaves out the large picture it declared",
      200_000,
      [
        makeCamera({
          type: "svc",
          score: { score: 10, producerScore: 10, producerScores: [10] },
          producerStats: measuring({
            "0.0": 60_000,
            "0.1": 90_000,
            "1.0": 0,
            "1.1": 0,
          }),
        }),
      ],
    ],
    [
      "one stream leaves out the frame rate it declared",
      700_000,
      [
        makeCamera({
          type: "svc",
          score: { score: 10, producerScore: 10, producerScores: [10] },
          producerStats: measuring({ "2.0": 600_000, "2.1": 600_000 }),
        }),
      ],
    ],
    ["the video has no layers", 71_000, [makeCamera({ type: "simple" })]],
    [
      "the room has only audio",
      71_000,
      [makeCamera({ kind: "audio", type: "simple" })],
    ],
    ["nobody else is there", 71_000, []],
  ])("never touches the limit when %s", async (_case, estimate, consumers) => {
    const receiver = await openReceiveTransport({ estimate, link: 5_000_000 });
    receiver.receive(...consumers);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(receiver.transport.setMaxOutgoingBitrate).not.toHaveBeenCalled();
    expect(receiver.transport.getStats).not.toHaveBeenCalled();
  });

  it("measures a camera once a second however many people watch it", async () => {
    const producerStats = vi.fn(
      measuring({ "0.0": 600_000, "0.1": 900_000, "0.2": 0 }),
    );
    const camera = {
      producerId: "one-camera",
      preferredLayers: { spatialLayer: 2, temporalLayer: 2 },
      producerStats,
    };
    for (let viewer = 0; viewer < 40; viewer += 1) {
      const receiver = await openReceiveTransport({
        estimate: 3_000_000,
        link: 5_000_000,
      });
      receiver.receive(makeCamera(camera));
    }

    await vi.advanceTimersByTimeAsync(10_000);

    expect(producerStats.mock.calls.length).toBeGreaterThan(0);
    expect(producerStats.mock.calls.length).toBeLessThanOrEqual(11);
  });

  it("needs no measuring while a sender has its largest picture switched off", async () => {
    const producerStats = vi.fn(measuring({ "0.0": 250_000 }));
    const receiver = await openReceiveTransport({
      estimate: 400_000,
      link: 5_000_000,
    });
    receiver.receive(
      makeCamera({
        score: { score: 10, producerScore: 10, producerScores: [10, 10, 0] },
        preferredLayers: { spatialLayer: 2, temporalLayer: 0 },
        producerStats,
      }),
    );

    await vi.advanceTimersByTimeAsync(10_000);

    expect(producerStats).not.toHaveBeenCalled();
    expect(receiver.caps).toEqual([]);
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
