import { EventEmitter } from "node:events";
import type { Producer } from "mediasoup-client/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyWebcamProducerNetworkProfile,
  setWebcamTopLayerParked,
} from "../src/app/lib/webcam-codec";
import {
  followWebcamTopLayerDemand,
  TOP_LAYER_RESTORE_RETRY_MS,
} from "../src/app/lib/webcam-top-layer-parking";

const makeProducer = (id = "cam", mimeType = "video/VP8") => {
  let parameters = {
    encodings: [
      { rid: "r0", active: true, maxBitrate: 80_000, maxFramerate: 15, scaleResolutionDownBy: 4 },
      { rid: "r1", active: true, maxBitrate: 250_000, maxFramerate: 30, scaleResolutionDownBy: 2 },
      { rid: "r2", active: true, maxBitrate: 1_650_000, maxFramerate: 30, scaleResolutionDownBy: 1 },
    ],
  };
  const write = async (next: typeof parameters) => {
    parameters = structuredClone(next);
  };
  const setParameters = vi.fn(write);
  const producer = {
    id,
    kind: "video",
    closed: false,
    track: { getSettings: () => ({ width: 1280, height: 720 }) },
    rtpSender: { getParameters: () => structuredClone(parameters), setParameters },
    rtpParameters: {
      codecs: [{ mimeType, clockRate: 90_000 }],
      encodings: [{ rid: "r0" }, { rid: "r1" }, { rid: "r2" }],
    },
  } as unknown as Producer;
  return {
    producer,
    setParameters,
    write,
    layers: () => parameters.encodings,
    top: () => parameters.encodings[2],
  };
};

describe("parking the webcam top layer", () => {
  it("lowers only the top layer's bitrate and leaves every layer on", async () => {
    const camera = makeProducer();
    const before = camera.layers();
    await setWebcamTopLayerParked(camera.producer, true);
    expect(camera.layers()).toEqual([
      before[0],
      before[1],
      { ...before[2], maxBitrate: 200_000 },
    ]);
    await setWebcamTopLayerParked(camera.producer, false);
    expect(camera.layers()).toEqual(before);
    await applyWebcamProducerNetworkProfile(camera.producer, "standard", "good");
    expect(camera.top().maxBitrate).toBe(1_650_000);
  });

  it("restores the limit the network state chose while the layer was parked", async () => {
    const camera = makeProducer();
    await setWebcamTopLayerParked(camera.producer, true);
    await applyWebcamProducerNetworkProfile(camera.producer, "standard", "poor");
    expect(camera.top()).toMatchObject({ maxBitrate: 15_000, maxFramerate: 3 });
    await setWebcamTopLayerParked(camera.producer, false);
    expect(camera.top()).toMatchObject({ maxBitrate: 15_000, maxFramerate: 3 });

    await setWebcamTopLayerParked(camera.producer, true);
    await applyWebcamProducerNetworkProfile(camera.producer, "standard", "good");
    expect(camera.top()).toMatchObject({ maxBitrate: 200_000, maxFramerate: 120 });
    await setWebcamTopLayerParked(camera.producer, false);
    expect(camera.top()).toMatchObject({ maxBitrate: 1_650_000, maxFramerate: 120 });
  });

  it("never turns on a layer that something else turned off", async () => {
    const camera = makeProducer();
    await setWebcamTopLayerParked(camera.producer, true);
    const parked = camera.producer.rtpSender!.getParameters();
    parked.encodings[2]!.active = false;
    await camera.producer.rtpSender!.setParameters(parked);
    await setWebcamTopLayerParked(camera.producer, false);
    expect(camera.top()).toMatchObject({ active: false, maxBitrate: 1_650_000 });
  });

  it("keeps the real limit when restoring fails, so a retry still restores it", async () => {
    const camera = makeProducer();
    await setWebcamTopLayerParked(camera.producer, true);
    camera.setParameters.mockRejectedValueOnce(new Error("busy"));
    await expect(setWebcamTopLayerParked(camera.producer, false)).rejects.toThrow("busy");
    await setWebcamTopLayerParked(camera.producer, false);
    expect(camera.top().maxBitrate).toBe(1_650_000);
  });

  it("forgets a limit the sender refused while the layer was parked", async () => {
    const camera = makeProducer();
    await setWebcamTopLayerParked(camera.producer, true);
    camera.setParameters.mockRejectedValue(new Error("busy"));
    await applyWebcamProducerNetworkProfile(camera.producer, "standard", "poor").catch(() => {});
    camera.setParameters.mockImplementation(camera.write);
    await setWebcamTopLayerParked(camera.producer, false);
    expect(camera.top().maxBitrate).toBe(1_650_000);
  });

  it("does not treat a layer as parked when parking it failed", async () => {
    const camera = makeProducer();
    camera.setParameters.mockRejectedValueOnce(new Error("busy"));
    await expect(setWebcamTopLayerParked(camera.producer, true)).rejects.toThrow("busy");
    await applyWebcamProducerNetworkProfile(camera.producer, "standard", "good");
    expect(camera.top().maxBitrate).toBe(1_650_000);
  });

  it("ends unparked when the demand returns while a slow parking is under way", async () => {
    const camera = makeProducer();
    let finishParking = () => {};
    camera.setParameters.mockImplementationOnce(async (next) => {
      await new Promise<void>((resolve) => {
        finishParking = resolve;
      });
      await camera.write(next);
    });
    const parking = setWebcamTopLayerParked(camera.producer, true);
    const restoring = setWebcamTopLayerParked(camera.producer, false);
    await vi.waitFor(() => expect(camera.setParameters).toHaveBeenCalled());
    finishParking();
    await Promise.all([parking, restoring]);
    expect(camera.top().maxBitrate).toBe(1_650_000);
  });

  it("leaves other codecs alone", async () => {
    const camera = makeProducer("cam", "video/H264");
    await setWebcamTopLayerParked(camera.producer, true);
    expect(camera.setParameters).not.toHaveBeenCalled();
  });
});

describe("following the server's demand for the webcam top layer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const follow = () => {
    const socket = new EventEmitter();
    const state = { producer: { id: "cam" } as { id: string } | null };
    const parked = new Map<string, boolean>();
    const setParked = vi.fn(async (producer: { id: string }, value: boolean) => {
      parked.set(producer.id, value);
    });
    const stop = followWebcamTopLayerDemand({
      roomId: "room",
      socket,
      getProducer: () => state.producer,
      setParked,
    });
    const tell = (wanted: boolean, overrides: Record<string, unknown> = {}) =>
      socket.emit("webcamTopLayerDemand", {
        roomId: "room",
        producerId: "cam",
        wanted,
        validForMs: 25_000,
        ...overrides,
      });
    return { socket, state, parked, setParked, stop, tell };
  };

  it("does nothing until the server says the layer is unwanted", async () => {
    const { setParked, tell } = follow();
    tell(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(setParked).not.toHaveBeenCalled();
  });

  it("restores the layer at once when it is wanted again", () => {
    const { parked, tell } = follow();
    tell(false);
    expect(parked.get("cam")).toBe(true);
    tell(true);
    expect(parked.get("cam")).toBe(false);
  });

  it("restores the layer when the server goes quiet, but not while it keeps renewing", async () => {
    const { parked, tell } = follow();
    tell(false);
    await vi.advanceTimersByTimeAsync(20_000);
    tell(false);
    await vi.advanceTimersByTimeAsync(24_999);
    expect(parked.get("cam")).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(parked.get("cam")).toBe(false);
  });

  it("restores the layer on a disconnect and when it stops following", () => {
    const first = follow();
    first.tell(false);
    first.socket.emit("disconnect", "transport close");
    expect(first.parked.get("cam")).toBe(false);

    const second = follow();
    second.tell(false);
    second.stop();
    expect(second.parked.get("cam")).toBe(false);
    second.tell(false);
    expect(second.parked.get("cam")).toBe(false);
  });

  it("starts a replaced camera with every layer on", () => {
    const { state, parked, tell } = follow();
    tell(false);
    state.producer = { id: "cam-2" };
    tell(false);
    expect(parked.has("cam-2")).toBe(false);
    tell(false, { producerId: "cam-2" });
    expect(parked.get("cam")).toBe(false);
    expect(parked.get("cam-2")).toBe(true);
  });

  it.each([
    ["another room", { roomId: "other" }],
    ["another camera", { producerId: "other" }],
    ["a lease longer than the limit", { validForMs: 25_001 }],
    ["no lease", { validForMs: undefined }],
  ])("ignores a message with %s", (_, overrides) => {
    const { setParked, tell } = follow();
    tell(false, overrides);
    expect(setParked).not.toHaveBeenCalled();
  });

  it("keeps trying until the layer is restored", async () => {
    const { parked, setParked, tell } = follow();
    tell(false);
    setParked
      .mockRejectedValueOnce(new Error("busy"))
      .mockRejectedValueOnce(new Error("busy"));
    tell(true);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_RESTORE_RETRY_MS);
    expect(parked.get("cam")).toBe(true);
    await vi.advanceTimersByTimeAsync(TOP_LAYER_RESTORE_RETRY_MS);
    expect(parked.get("cam")).toBe(false);
  });
});
