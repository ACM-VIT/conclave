import { EventEmitter } from "node:events";
import {
  WEBCAM_TOP_LAYER_UNWANTED_VALID_MS,
  webcamTopLayerDemandSchema,
  type WebcamTopLayerDemand,
} from "@conclave/meeting-core/webcam-top-layer-demand";
import type { Consumer, Producer, Router } from "mediasoup/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "../config/classes/Client.js";
import { Room } from "../config/classes/Room.js";
import {
  TOP_LAYER_UNWANTED_DELAY_MS,
  TOP_LAYER_UNWANTED_RENEW_MS,
} from "../server/webcamTopLayerDemand.js";

type Layers = { spatialLayer: number; temporalLayer?: number };

const closable = <T extends object>(fields: T) => {
  const observer = new EventEmitter();
  const media = Object.assign(new EventEmitter(), {
    closed: false,
    paused: false,
    observer,
    close: () => {
      if (media.closed) return;
      media.closed = true;
      observer.emit("close");
    },
    ...fields,
  });
  return media;
};

const makeCamera = (id: string, encodings = 3, mimeType = "video/VP8") =>
  closable({
    id,
    kind: "video",
    type: "simulcast",
    appData: { type: "webcam" },
    score: [],
    rtpParameters: {
      codecs: [{ mimeType, payloadType: 96, clockRate: 90_000 }],
      encodings: Array.from({ length: encodings }, (_, index) => ({ rid: `r${index}` })),
    },
  }) as unknown as Producer;

const makeRoom = () => {
  const room = new Room({
    id: "room",
    clientId: "conclave",
    workerPid: null,
    router: {
      closed: false,
      close: () => {},
      rtpCapabilities: { codecs: [], headerExtensions: [] },
    } as unknown as Router,
  });
  const told: WebcamTopLayerDemand[] = [];
  const owner = new Client({
    id: "owner",
    socket: {
      emit: (event: string, payload: unknown) => {
        if (event === "webcamTopLayerDemand") {
          told.push(webcamTopLayerDemandSchema.parse(payload));
        }
      },
    } as never,
  });
  room.addClient(owner);
  const publish = (camera: Producer) => {
    owner.addProducer(camera);
    room.indexClientProducer(owner.id, camera, "webcam");
    room.refreshWebcamReceiverCapacityProof(camera.id);
  };
  let feeds = 0;
  const watch = (id: string, camera: Producer, preferredLayers?: Layers) => {
    const viewer =
      room.getClient(id) ?? new Client({ id, socket: { emit: () => {} } as never });
    if (!room.getClient(id)) room.addClient(viewer);
    const consumer = closable({
      id: `${id}-${camera.id}-${feeds += 1}`,
      producerId: camera.id,
      kind: "video",
      type: "simulcast",
      producerPaused: false,
      priority: 1,
      preferredLayers,
      currentLayers: undefined,
      score: { score: 10, producerScore: 10, producerScores: [] },
      rtpParameters: { codecs: [], encodings: [] },
      appData: {},
    }) as unknown as Consumer;
    viewer.addConsumer(consumer, { producerUserId: owner.id, type: "webcam" });
    room.refreshWebcamReceiverCapacityProof(camera.id);
    const prefer = (layers: Layers | undefined) => {
      Object.assign(consumer, { preferredLayers: layers });
      room.refreshWebcamReceiverCapacityProof(camera.id);
    };
    const leave = () => {
      consumer.close();
      room.refreshWebcamReceiverCapacityProof(camera.id);
    };
    return { prefer, leave };
  };
  return { room, told, publish, watch };
};

const LOW: Layers = { spatialLayer: 0 };
const TOP: Layers = { spatialLayer: 2 };
const said = (told: WebcamTopLayerDemand[]) => told.map(({ wanted }) => wanted);

describe("webcam top layer demand", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says the top layer is unwanted only after nobody wanted it for the whole delay", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    watch("a", camera, LOW);
    watch("b", camera, { spatialLayer: 1 });
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS - 1);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told).toEqual([
      {
        roomId: "room",
        producerId: "cam",
        wanted: false,
        validForMs: WEBCAM_TOP_LAYER_UNWANTED_VALID_MS,
      },
    ]);
    room.close();
  });

  it("asks for the top layer at once when a viewer enlarges the tile", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    watch("a", camera, LOW);
    const viewer = watch("b", camera, LOW);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS);
    viewer.prefer(TOP);
    expect(said(told)).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said(told)).toEqual([false, true]);

    viewer.prefer(LOW);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS - 1);
    expect(said(told)).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(1);
    expect(said(told)).toEqual([false, true, false]);
    room.close();
  });

  it("starts the delay again when the tile was enlarged for a moment", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    const viewer = watch("a", camera, LOW);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS - 1_000);
    viewer.prefer(TOP);
    viewer.prefer(LOW);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS - 1);
    expect(told).toEqual([]);
    room.close();
  });

  it("counts a viewer that never sent a preference as wanting the top layer", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    watch("a", camera, LOW);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS);
    watch("older-client", camera);
    expect(said(told)).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said(told)).toEqual([false, true]);
    room.close();
  });

  it("renews before the sender's lease runs out", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    watch("a", camera, LOW);
    await vi.advanceTimersByTimeAsync(
      TOP_LAYER_UNWANTED_DELAY_MS + 3 * TOP_LAYER_UNWANTED_RENEW_MS,
    );
    expect(said(told)).toEqual([false, false, false, false]);
    expect(2 * TOP_LAYER_UNWANTED_RENEW_MS).toBeLessThan(
      WEBCAM_TOP_LAYER_UNWANTED_VALID_MS,
    );
    room.close();
  });

  it("notices when the only viewer who wanted the top layer leaves", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    watch("a", camera, LOW);
    const viewer = watch("b", camera, TOP);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(told).toEqual([]);
    viewer.leave();
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS);
    expect(said(told)).toEqual([false]);
    room.close();
  });

  it("keeps the top layer while a viewer still has an earlier feed that shows it", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    const earlier = watch("a", camera, TOP);
    watch("a", camera, LOW);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(told).toEqual([]);

    earlier.leave();
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS);
    expect(said(told)).toEqual([false]);
    room.close();
  });

  it("gives a replacement camera the whole delay", async () => {
    const { room, told, publish, watch } = makeRoom();
    const first = makeCamera("cam");
    publish(first);
    watch("a", first, LOW);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS);
    const second = makeCamera("cam-2");
    publish(second);
    first.close();
    watch("a", second, LOW);
    told.length = 0;
    await vi.advanceTimersByTimeAsync(TOP_LAYER_UNWANTED_DELAY_MS - 1);
    expect(told.filter(({ producerId }) => producerId === "cam-2")).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told.at(-1)).toMatchObject({ producerId: "cam-2", wanted: false });
    room.close();
  });

  it.each([
    ["two layers", makeCamera("cam", 2)],
    ["another codec", makeCamera("cam", 3, "video/H264")],
  ])("says nothing about a camera with %s", async (_, camera) => {
    const { room, told, publish, watch } = makeRoom();
    publish(camera);
    watch("a", camera, LOW);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(told).toEqual([]);
    room.close();
  });

  it("stops its timers when the room closes", async () => {
    const { room, told, publish, watch } = makeRoom();
    const camera = makeCamera("cam");
    publish(camera);
    watch("a", camera, LOW);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    room.close();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(told).toEqual([]);
  });
});
