import { act, createElement, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import type { Socket } from "socket.io-client";
import { useMeetMedia } from "../src/app/hooks/useMeetMedia";
import { useMeetRefs } from "../src/app/hooks/useMeetRefs";
import { useMeetSocket } from "../src/app/hooks/useMeetSocket";
import { useMeetState } from "../src/app/hooks/useMeetState";
import { TURNED_OFF_BY_HOST } from "@conclave/meeting-core/host-commands";
import { EARLY_CONNECTION_REFUSED } from "@conclave/meeting-core/early-connection";
import type { PresenterName } from "@conclave/meeting-core/public-name";
import { createEarlyConnections } from "../src/app/lib/early-connection";
import { CAMERA_CHECK_MS } from "../src/app/lib/camera-watch";
import { captureGeneration, captureHeldCanvas } from "../src/app/lib/media-captures";
import { DEFAULT_MEDIA_QUALITY_SETTINGS, type MediaQualitySettings } from "../src/app/lib/media-quality-settings";
import { getNoiseCancellationSourceTrack } from "../src/app/lib/noise-cancellation";

type Kind = "audio" | "video";
type Listener = (event: Event) => void;

export type Hold = "capture" | "noiseSetup" | "replaceTrack" | "produce" | "producerTransport" | "consumerTransport" | "toggleMute" | "resume" | "applyConstraints" | "connectAck" | "produceAck" | "sendPath" | "deviceLoad";

const RTP_CAPABILITIES = {
  codecs: [
    { kind: "audio", mimeType: "audio/opus", clockRate: 48000, channels: 2, preferredPayloadType: 100, parameters: {} },
    { kind: "video", mimeType: "video/VP8", clockRate: 90000, preferredPayloadType: 101, parameters: {} },
  ],
  headerExtensions: [],
};

export class World {
  tracks: FakeTrack[] = [];
  contexts: FakeAudioContext[] = [];
  producers: FakeProducer[] = [];
  holds = new Set<Hold>();
  pending: Array<{ hold: Hold; release: () => void }> = [];
  failCaptures: Kind[] = [];
  unpluggedDevices = new Set<string>();
  extraDevices: Array<{ kind: string; deviceId: string; label: string; groupId: string }> = [];
  systemMicrophoneGroup: string | undefined;
  systemMicrophoneId = "default";
  joinRefusal: string | null = null;
  joinAnswer: { status: string } | null = null;
  produceRoundTripMs = Number(process.env.IN_CALL_PRODUCE_RTT_MS ?? 0);
  roundTripsInFlight = 0;
  sent: Array<{ producer: string; kind: Kind; source: string | null }> = [];
  background: "none" | "loading" | "ready" = "none";
  refusals = new Map<string, number>();
  lostRequests = new Map<string, number>();
  unconnectedTransports = new Set<string>();
  onProduce = () => {};
  captureRefusalName = "NotReadableError";
  deadCameras = new Set<string>();
  cameraRefusesConstraints = false;
  contextsStartSuspended = false;
  deviceListeners = new Set<() => void>();
  socketEvents: Array<{ event: string; payload: unknown }> = [];
  framesSent = new Map<string, number>();
  senderLimit = "none";
  sentPictures = 0;
  isSentTrackStuck = false;
  sfuJoined = false;
  sendsTransportsWithJoin = true;
  refusalMessages = new Map<string, string>();
  joinRequests: { prepare: boolean }[] = [];
  routeRtpCapabilities: object | undefined = RTP_CAPABILITIES;
  reservedProducerIds: string[] = [];
  sfuProducerTransportId: string | null = null;
  otherPresenter: PresenterName | null = null;
  isSharingTurnedOff = false;
  sfu = new Map<string, { transportId: string; kind: Kind; type: string; paused: boolean; closed: boolean }>();
  private count = 0;

  closeSfuProducerTransport() {
    const transportId = this.sfuProducerTransportId;
    this.sfuProducerTransportId = null;
    this.sfu.forEach((producer) => {
      if (producer.transportId === transportId) producer.closed = true;
    });
  }

  refuse(name: string) {
    const left = this.refusals.get(name) ?? 0;
    if (left <= 0) return false;
    this.refusals.set(name, left - 1);
    return true;
  }

  nextId(prefix: string) {
    this.count += 1;
    return `${prefix}-${this.count}`;
  }

  track(kind: Kind, source: string, deviceId = "default") {
    const groupId = kind === "audio" && deviceId === this.systemMicrophoneId ? this.systemMicrophoneGroup : undefined;
    const track = new FakeTrack(this, this.nextId(`${source}-${kind}`), kind, source, deviceId, groupId);
    this.tracks.push(track);
    return track;
  }

  wait(hold: Hold): Promise<void> {
    if (!this.holds.has(hold)) return Promise.resolve();
    return new Promise((resolve) => this.pending.push({ hold, release: resolve }));
  }

  releaseOne(index: number) {
    const [entry] = this.pending.splice(index, 1);
    entry?.release();
  }

  releaseAll() {
    this.holds.clear();
    this.pending.splice(0).forEach((entry) => entry.release());
  }
}

export class FakeTrack {
  readyState: MediaStreamTrackState = "live";
  enabled = true;
  muted = false;
  contentHint = "";
  onended: (() => void) | null = null;
  onmute: (() => void) | null = null;
  onunmute: (() => void) | null = null;
  private listeners = new Map<string, Set<Listener>>();

  constructor(
    private readonly world: World,
    readonly id: string,
    readonly kind: Kind,
    readonly source: string,
    readonly deviceId: string,
    readonly groupId?: string,
  ) {}

  stop() {
    this.readyState = "ended";
  }

  private pictures = 0;

  get stats() {
    if (this.kind !== "video" || this.source !== "device") return null;
    if (this.readyState === "live" && !this.world.deadCameras.has(this.deviceId)) this.pictures += 1;
    return { totalFrames: this.pictures };
  }

  lose() {
    if (this.readyState === "ended") return;
    this.readyState = "ended";
    this.onended?.();
    this.listeners.get("ended")?.forEach((listener) => listener(new Event("ended")));
  }

  origin: FakeTrack | null = null;

  clone() {
    const clone = this.world.track(this.kind, "clone", this.deviceId);
    clone.origin = this;
    return clone;
  }

  getSettings() {
    if (this.kind === "audio") return { deviceId: this.deviceId, groupId: this.groupId, sampleRate: 48000, channelCount: 1 };
    return this.world.cameraRefusesConstraints
      ? { deviceId: this.deviceId, width: 160, height: 90, frameRate: 10 }
      : { deviceId: this.deviceId, width: 1280, height: 720, frameRate: 30 };
  }

  getConstraints() {
    return {};
  }

  getCapabilities() {
    return {};
  }

  async applyConstraints() {
    if (this.world.holds.has("applyConstraints")) await this.world.wait("applyConstraints");
    if (this.kind === "video" && (this.world.cameraRefusesConstraints || this.world.refuse("applyConstraints"))) {
      const error = new Error("the rig camera refuses new constraints");
      error.name = "OverconstrainedError";
      throw error;
    }
  }

  addEventListener(type: string, listener: Listener) {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }
}

export class FakeStream {
  readonly id: string;
  private readonly tracks: FakeTrack[];

  constructor(tracks: FakeTrack[] = []) {
    this.tracks = [...tracks];
    this.id = `stream-${this.tracks.map((track) => track.id).join("+")}`;
  }

  getTracks() {
    return [...this.tracks];
  }

  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === "audio");
  }

  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === "video");
  }

  addTrack(track: FakeTrack) {
    if (!this.tracks.includes(track)) this.tracks.push(track);
  }

  removeTrack(track: FakeTrack) {
    const index = this.tracks.indexOf(track);
    if (index >= 0) this.tracks.splice(index, 1);
  }

  addEventListener() {}
  removeEventListener() {}
}

class FakeParam {
  value = 0;
  setValueAtTime() {}
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
  setTargetAtTime() {}
  cancelScheduledValues() {}
}

class FakeAudioNode {
  readonly outputs = new Set<FakeAudioNode>();
  type = "";
  frequency = new FakeParam();
  Q = new FakeParam();
  gain = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  fftSize = 0;
  frequencyBinCount = 0;
  smoothingTimeConstant = 0;
  stream = new FakeStream();

  constructor(readonly context: FakeAudioContext) {}

  connect(node: FakeAudioNode) {
    this.outputs.add(node);
    return node;
  }

  disconnect() {
    this.outputs.clear();
  }

  start() {}
  stop() {}
  getFloatTimeDomainData() {}
  getByteFrequencyData() {}
  getByteTimeDomainData() {}
}

export class FakeAudioContext {
  state: AudioContextState;
  sampleRate = 48000;
  currentTime = 0;
  readonly destination: FakeAudioNode;
  readonly outputs: FakeTrack[] = [];

  private readonly world: World;

  constructor() {
    this.world = activeWorld();
    this.state = this.world.contextsStartSuspended ? "suspended" : "running";
    this.destination = new FakeAudioNode(this);
    this.world.contexts.push(this);
  }

  readonly audioWorklet = {
    addModule: async () => {
      await this.world.wait("noiseSetup");
      throw new Error("no worklets in this rig");
    },
  };

  async resume() {
    await this.world.wait("resume");
    if (this.state !== "closed") this.state = "running";
  }

  async close() {
    this.state = "closed";
  }

  addEventListener() {}
  removeEventListener() {}

  async setSinkId() {
    await this.world.wait("noiseSetup");
  }

  createMediaStreamSource() {
    return new FakeAudioNode(this);
  }

  createBiquadFilter() {
    return new FakeAudioNode(this);
  }

  createDynamicsCompressor() {
    return new FakeAudioNode(this);
  }

  createGain() {
    return new FakeAudioNode(this);
  }

  createAnalyser() {
    return new FakeAudioNode(this);
  }

  createOscillator() {
    return new FakeAudioNode(this);
  }

  createMediaStreamDestination() {
    const node = new FakeAudioNode(this);
    const track = this.world.track("audio", "web-audio");
    this.outputs.push(track);
    node.stream = new FakeStream([track]);
    return node;
  }
}

class FakeEmitter {
  private readonly listeners = new Map<string, Set<() => void>>();

  on(event: string, listener: () => void) {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
    return this;
  }

  once(event: string, listener: () => void) {
    const wrapped = () => {
      this.off(event, wrapped);
      listener();
    };
    return this.on(event, wrapped);
  }

  off(event: string, listener: () => void) {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  emit(event: string) {
    [...(this.listeners.get(event) ?? [])].forEach((listener) => listener());
  }
}

export class FakeProducer {
  closed = false;
  paused: boolean;
  readonly rtpParameters: { codecs: Array<{ mimeType: string }>; encodings: Array<Record<string, unknown>> };
  readonly rtpSender: { getParameters: () => { encodings: Array<Record<string, unknown>> }; setParameters: () => Promise<void> };
  readonly observer = new FakeEmitter();
  private readonly handlers = new Map<string, Set<() => void>>();

  constructor(
    private readonly world: World,
    readonly id: string,
    readonly kind: Kind,
    public track: FakeTrack | null,
    readonly appData: Record<string, unknown>,
    encodings: Array<Record<string, unknown>> | undefined,
  ) {
    this.paused = track !== null && !track.enabled;
    const parameters = (encodings ?? [{}]).map((encoding) => ({ ...encoding }));
    this.rtpParameters = {
      codecs: [{ mimeType: kind === "video" ? "video/VP8" : "audio/opus" }],
      encodings: parameters,
    };
    this.rtpSender = {
      getParameters: () => ({ encodings: parameters }),
      setParameters: async () => {
        if (world.refuse("setParameters")) throw new Error("the rig refused setParameters");
      },
    };
    world.producers.push(this);
    world.sent.push({ producer: id, kind, source: track?.source ?? null });
  }

  pause() {
    this.paused = true;
    if (this.track) this.track.enabled = false;
  }

  resume() {
    this.paused = false;
    if (this.track) this.track.enabled = true;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.observer.emit("close");
  }

  async replaceTrack({ track }: { track: FakeTrack | null }) {
    await this.world.wait("replaceTrack");
    if (this.closed) throw new Error("closed");
    if (this.world.refuse("replaceTrack")) throw new Error("the rig refused replaceTrack");
    this.track = track;
    if (track) track.enabled = !this.paused;
    this.world.sent.push({ producer: this.id, kind: this.kind, source: track?.source ?? null });
  }

  async setRtpEncodingParameters() {
    if (this.world.refuse("setParameters")) throw new Error("the rig refused setParameters");
  }
  async setMaxSpatialLayer() {
    if (this.world.refuse("setParameters")) throw new Error("the rig refused setParameters");
  }

  async getStats() {
    const frames = this.world.framesSent.get(this.id) ?? 0;
    if (!this.world.isSentTrackStuck) this.world.sentPictures += 60;
    return new Map<string, object>([
      ["source", { type: "media-source", kind: this.kind, frames: this.world.sentPictures }],
      [
        "out",
        {
          type: "outbound-rtp",
          kind: this.kind,
          framesEncoded: frames,
          framesSent: frames,
          bytesSent: frames * 1000,
          framesPerSecond: 0,
          qualityLimitationReason: this.world.senderLimit,
        },
      ],
    ]);
  }

  on(event: string, handler: () => void) {
    const set = this.handlers.get(event) ?? new Set();
    set.add(handler);
    this.handlers.set(event, set);
  }

  off(event: string, handler: () => void) {
    this.handlers.get(event)?.delete(handler);
  }

  closeTransport() {
    if (this.closed) return;
    this.closed = true;
    this.handlers.get("transportclose")?.forEach((handler) => handler());
    this.observer.emit("close");
  }
}

type TransportHandler = (...args: unknown[]) => void;

class FakeTransport {
  closed = false;
  readonly appData = {};
  readonly observer = { on() {}, off() {} };
  private connected = false;
  private readonly handlers = new Map<string, TransportHandler>();

  constructor(
    private readonly world: World,
    readonly id: string,
  ) {}

  get connectionState() {
    return this.world.unconnectedTransports.has(this.id) ? "connecting" : "connected";
  }

  on(event: string, handler: TransportHandler) {
    this.handlers.set(event, handler);
  }

  off() {}

  close() {
    this.closed = true;
  }

  changeState(state: string) {
    this.handlers.get("connectionstatechange")?.(state);
  }

  async restartIce() {}

  async getStats() {
    return new Map();
  }

  async produce(options: {
    track: FakeTrack;
    encodings?: Array<Record<string, unknown>>;
    appData?: Record<string, unknown>;
  }) {
    if (!this.connected) {
      this.connected = true;
      await new Promise<void>((resolve, reject) =>
        this.handlers.get("connect")?.({ dtlsParameters: {} }, resolve, reject),
      );
      void this.world.wait("sendPath").then(() => {
        if (!this.closed && this.connectionState === "connected") {
          this.handlers.get("connectionstatechange")?.("connected");
        }
      });
    }
    await this.world.wait("produce");
    if (this.closed) throw new Error("transport closed");
    this.world.onProduce();
    const id = await new Promise<string>((resolve, reject) =>
      this.handlers.get("produce")?.(
        { kind: options.track.kind, rtpParameters: {}, appData: options.appData ?? {} },
        ({ id: producerId }: { id: string }) => {
          this.world.roundTripsInFlight += 1;
          setTimeout(() => {
            this.world.roundTripsInFlight -= 1;
            resolve(producerId);
          }, this.world.produceRoundTripMs);
        },
        reject,
      ),
    );
    if (this.closed) throw new Error("transport closed");
    return new FakeProducer(this.world, id, options.track.kind, options.track, options.appData ?? {}, options.encodings);
  }

  async consume() {
    throw new Error("nothing to consume in this rig");
  }
}

export const makeDeviceClass = (world: World) =>
  class FakeDevice {
    handlerName = "Chrome111";
    loaded = false;
    rtpCapabilities = RTP_CAPABILITIES;
    sendRtpCapabilities = RTP_CAPABILITIES;
    recvRtpCapabilities = RTP_CAPABILITIES;
    sctpCapabilities = { numStreams: { OS: 1024, MIS: 1024 } };

    async load() {
      await world.wait("deviceLoad");
      this.loaded = true;
    }

    canProduce() {
      return true;
    }

    createSendTransport({ id }: { id: string }) {
      return new FakeTransport(world, id);
    }

    createRecvTransport({ id }: { id: string }) {
      return new FakeTransport(world, id);
    }
  };

const openSfuTransport = (world: World, prefix: string) => ({
  id: world.nextId(prefix),
  iceParameters: {},
  iceCandidates: [],
  dtlsParameters: {},
});

const openSfuProducerTransport = (world: World) => {
  world.closeSfuProducerTransport();
  const transport = openSfuTransport(world, "sfu-send");
  world.sfuProducerTransportId = transport.id;
  return transport;
};

const answerJoinTransports = (world: World, wanted: { producer?: boolean; consumer?: boolean } | undefined) => {
  if (!wanted || !world.sendsTransportsWithJoin) return {};
  const producerIds = { audio: world.nextId("reserved-audio"), video: world.nextId("reserved-video") };
  if (wanted.producer) world.reservedProducerIds = Object.values(producerIds);
  return {
    transports: {
      ...(wanted.producer ? { producer: { ...openSfuProducerTransport(world), producerIds } } : {}),
      ...(wanted.consumer ? { consumer: openSfuTransport(world, "sfu-recv") } : {}),
    },
  };
};

const SFU_ACKS: Record<string, (payload: Record<string, unknown>, world: World) => unknown> = {
  joinRoom: (payload, world) => {
    if (world.joinAnswer) return world.joinAnswer;
    world.sfuJoined = true;
    return {
      ...answerJoinTransports(world, payload.transports as { producer?: boolean; consumer?: boolean } | undefined),
      rtpCapabilities: RTP_CAPABILITIES,
      existingProducers: [],
      hostUserId: "host#session",
      hostUserIds: ["host#session"],
      ownerUserIds: ["host#session"],
      roomId: "test-room",
    };
  },
  updateMediaCapabilities: () => ({ error: "unsupported in this rig" }),
  createProducerTransport: (_payload, world) => {
    if (!world.sfuJoined) return { error: "Not in a room" };
    return openSfuProducerTransport(world);
  },
  createConsumerTransport: (_payload, world) => {
    if (!world.sfuJoined) return { error: "Not in a room" };
    return openSfuTransport(world, "sfu-recv");
  },
  produce: (payload, world) => {
    if (world.sfuProducerTransportId === null) return { error: "Not ready to produce" };
    const transportId = String(payload.transportId);
    if (transportId !== world.sfuProducerTransportId) return { error: "Stale producer transport" };
    const reserved = payload.producerId as string | undefined;
    if (reserved && !world.reservedProducerIds.includes(reserved)) return { error: "Unknown producer ID" };
    world.reservedProducerIds = world.reservedProducerIds.filter((id) => id !== reserved);
    const appData = (payload.appData ?? {}) as { type?: string; paused?: boolean; takeOverFrom?: string };
    if (appData.type === "screen" && world.isSharingTurnedOff) {
      return { error: "The host has blocked participants from sharing their screen", code: TURNED_OFF_BY_HOST };
    }
    if (world.otherPresenter && appData.type === "screen" && payload.kind === "video") {
      if (appData.takeOverFrom !== world.otherPresenter.userId) {
        return { error: "Screen is already being shared", presenter: world.otherPresenter };
      }
      world.otherPresenter = null;
    }
    const producerId = reserved ?? world.nextId("producer");
    world.sfu.set(producerId, {
      transportId,
      kind: payload.kind as Kind,
      type: appData.type ?? "webcam",
      paused: appData.paused === true,
      closed: false,
    });
    return { producerId };
  },
  toggleMute: (payload, world) => {
    const producer = world.sfu.get(String(payload.producerId));
    if (!producer || producer.closed) return { error: "Producer not found" };
    producer.paused = payload.paused === true;
    return { success: true };
  },
  toggleCamera: (payload, world) => {
    const producer = world.sfu.get(String(payload.producerId));
    if (!producer || producer.closed) return { error: "Producer not found" };
    producer.paused = payload.paused === true;
    return { success: true };
  },
  closeProducer: (payload, world) => {
    const producer = world.sfu.get(String(payload.producerId));
    if (producer) producer.closed = true;
    return { success: true };
  },
  getProducers: () => ({ producers: [] }),
  syncProducers: () => ({ producers: [] }),
};

const ACK_HOLDS: Partial<Record<string, Hold>> = {
  createProducerTransport: "producerTransport",
  createConsumerTransport: "consumerTransport",
  toggleMute: "toggleMute",
  connectProducerTransport: "connectAck",
  connectConsumerTransport: "connectAck",
  produce: "produceAck",
};

const createSocket = (world: World) => {
  const handlers = new Map<string, Set<(...args: never[]) => void>>();
  const respond = (event: string, args: unknown[], withError: boolean) => {
    const ack = args.at(-1);
    const payload = (typeof args[0] === "object" && args[0] !== null ? args[0] : {}) as Record<string, unknown>;
    world.socketEvents.push({ event, payload });
    if (typeof ack !== "function") return;
    const lost = world.lostRequests.get(event) ?? 0;
    if (lost > 0) {
      world.lostRequests.set(event, lost - 1);
      return;
    }
    const refusals = world.refusals.get(event) ?? 0;
    if (refusals > 0) world.refusals.set(event, refusals - 1);
    if (refusals > 0 && /^connect\w+Transport$/.test(event)) {
      world.unconnectedTransports.add(String(payload.transportId));
    }
    const response =
      refusals > 0 ? { error: world.refusalMessages.get(event) ?? `the rig refused ${event}` } : (SFU_ACKS[event]?.(payload, world) ?? { success: true });
    const held = ACK_HOLDS[event];
    void (held ? world.wait(held) : Promise.resolve()).then(() => {
      if (withError) (ack as (error: null, response: unknown) => void)(null, response);
      else (ack as (response: unknown) => void)(response);
    });
  };
  const socket = {
    id: "socket-1",
    connected: false,
    io: { on() {}, off() {}, engine: { on() {}, off() {}, transport: { close() {} } }, opts: {} },
    on: vi.fn((event: string, handler: (...args: never[]) => void) => {
      const set = handlers.get(event) ?? new Set();
      set.add(handler);
      handlers.set(event, set);
      return socket;
    }),
    once: vi.fn((event: string, handler: (...args: never[]) => void) => {
      socket.on(event, handler);
      return socket;
    }),
    off: vi.fn((event: string, handler?: (...args: never[]) => void) => {
      if (handler) handlers.get(event)?.delete(handler);
      else handlers.delete(event);
      return socket;
    }),
    emit: vi.fn((event: string, ...args: unknown[]) => {
      respond(event, args, false);
      return socket;
    }),
    timeout: vi.fn(() => ({
      emit: (event: string, ...args: unknown[]) => respond(event, args, true),
    })),
    disconnect: vi.fn(() => {
      socket.connected = false;
      world.sfuJoined = false;
      world.closeSfuProducerTransport();
      dispatch("disconnect", "io client disconnect");
      return socket;
    }),
    removeAllListeners: vi.fn(() => {
      handlers.clear();
      return socket;
    }),
  };
  const dispatch = (event: string, ...args: unknown[]) => {
    handlers.get(event)?.forEach((handler) => handler(...(args as never[])));
  };
  return { socket, dispatch };
};

let currentWorld: World | null = null;
const activeWorld = () => {
  if (!currentWorld) throw new Error("No rig world is active");
  return currentWorld;
};

const deviceIdOf = (constraint: unknown): string => {
  if (!constraint || typeof constraint !== "object") return "default";
  const deviceId = (constraint as { deviceId?: unknown }).deviceId;
  if (typeof deviceId === "string") return deviceId;
  if (deviceId && typeof deviceId === "object") {
    const exact = (deviceId as { exact?: unknown; ideal?: unknown }).exact ?? (deviceId as { ideal?: unknown }).ideal;
    if (typeof exact === "string") return exact;
  }
  return "default";
};

export const installMediaWorld = (world: World) => {
  currentWorld = world;
  const mediaDevices = {
    getUserMedia: vi.fn(async (constraints?: MediaStreamConstraints) => {
      await world.wait("capture");
      if (world.refuse("getUserMedia")) {
        const error = new Error("the rig refused getUserMedia");
        error.name = world.captureRefusalName;
        throw error;
      }
      const kinds: Kind[] = [];
      if (constraints?.audio) kinds.push("audio");
      if (constraints?.video) kinds.push("video");
      if (kinds.some((kind) => world.unpluggedDevices.has(deviceIdOf(constraints?.[kind])))) {
        const error = new Error("the device is not plugged in");
        error.name = "OverconstrainedError";
        throw error;
      }
      const failed = kinds.find((kind) => world.failCaptures.includes(kind));
      if (failed) {
        const error = new Error(`${failed} unavailable`);
        error.name = "NotReadableError";
        throw error;
      }
      return new FakeStream(
        kinds.map((kind) => {
          const asked = deviceIdOf(constraints?.[kind]);
          return world.track(kind, "device", kind === "audio" && asked === "default" ? world.systemMicrophoneId : asked);
        }),
      ) as unknown as MediaStream;
    }),
    getDisplayMedia: vi.fn(async () => new FakeStream([world.track("video", "screen")]) as unknown as MediaStream),
    enumerateDevices: vi.fn(async () => [
      { kind: "audioinput", deviceId: world.systemMicrophoneId, label: "Mic", groupId: world.systemMicrophoneGroup ?? "g1" },
      { kind: "audioinput", deviceId: "mic-2", label: "Mic 2", groupId: "g2" },
      { kind: "videoinput", deviceId: "default", label: "Camera", groupId: "g3" },
      { kind: "videoinput", deviceId: "cam-2", label: "Camera 2", groupId: "g4" },
      ...world.extraDevices,
    ].filter(({ deviceId }) => !world.unpluggedDevices.has(deviceId))),
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "devicechange") world.deviceListeners.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "devicechange") world.deviceListeners.delete(listener);
    }),
  };
  Object.defineProperty(navigator, "mediaDevices", { value: mediaDevices, configurable: true });
  vi.stubGlobal("MediaStream", FakeStream);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return mediaDevices;
};

type RigState = ReturnType<typeof useMeetState>;
type RigRefs = ReturnType<typeof useMeetRefs>;
export type RigApi = {
  refs: RigRefs;
  state: RigState;
  media: ReturnType<typeof useMeetMedia>;
  socket: ReturnType<typeof useMeetSocket>;
  selected: Partial<Record<Kind | "speaker", string>>;
  switchDevice: (kind: Kind, deviceId: string) => Promise<void>;
  setNoiseCancellation: (enabled: boolean) => void;
  setVideoEffects: (count: number) => void;
  setCameraSettings: (camera: MediaQualitySettings["camera"]) => void;
  setCameraHeldBack: (isHeldBack: boolean) => void;
  setBackgroundReady: (isReady: boolean) => void;
};

const noop = () => {};
const withDefaults = <T extends object>(supplied: T) =>
  new Proxy(supplied, {
    get: (target, key) =>
      key in target
        ? Reflect.get(target, key)
        : typeof key === "string" && (key.startsWith("set") || key.startsWith("on") || key === "dispatchParticipants" || key === "clearReactions" || key === "addReaction")
          ? noop
          : undefined,
  });

export type InCallRigOptions = {
  noiseCancellation?: boolean;
  picks?: Partial<Record<Kind, string>>;
  requestInviteCode?: (asked: { wasWrong: boolean }) => Promise<string | null>;
  refusesEarlySockets?: boolean;
  hidesRoom?: boolean;
  audioOnly?: boolean;
};
export const VIEWER = { id: "viewer", name: "Viewer" };

export const createInCallRig = async (
  world: World,
  { noiseCancellation = false, picks = {}, requestInviteCode, refusesEarlySockets = false, hidesRoom = false, audioOnly = false }: InCallRigOptions = {},
) => {
  const askToJoin = async (prepare: boolean) => {
    world.joinRequests.push({ prepare });
    if (world.joinRefusal) throw new Error(world.joinRefusal);
    return { token: "test-token", sfuUrl: "http://localhost:3031", rtpCapabilities: world.routeRtpCapabilities };
  };
  const early = createSocket(world);
  const earlyConnections = createEarlyConnections({
    askToJoin: () => askToJoin(true),
    openSocket: async () => {
      if (refusesEarlySockets) throw new Error(EARLY_CONNECTION_REFUSED);
      early.socket.connected = true;
      return early.socket as unknown as Socket;
    },
  });
  const { socket, dispatch } = createSocket(world);
  let connections = 0;
  const io = vi.fn(() => {
    setTimeout(() => {
      if (world.refuse("connect")) {
        dispatch("connect_error", new Error("websocket error"));
        return;
      }
      connections += 1;
      socket.id = `socket-${connections}`;
      socket.connected = true;
      dispatch("connect");
    }, 0);
    return socket;
  });
  const Device = makeDeviceClass(world);
  const intervals = new Map<number, { delay: number; callback: () => void }>();
  let intervalCount = 0;
  let skippedMs = 0;
  const realNow = performance.now.bind(performance);
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => realNow() + skippedMs);
  const setIntervalSpy = vi.spyOn(window, "setInterval").mockImplementation(((callback: () => void, delay?: number) => {
    intervalCount += 1;
    intervals.set(intervalCount, { delay: delay ?? 0, callback });
    return intervalCount;
  }) as unknown as typeof window.setInterval);
  const clearIntervalSpy = vi.spyOn(window, "clearInterval").mockImplementation(((id?: number) => {
    if (id !== undefined) intervals.delete(id);
  }) as typeof window.clearInterval);
  let rig!: RigApi;

  function Client() {
    const refs = useMeetRefs();
    const state = useMeetState({ initialRoomId: "test-room", deviceIntents: refs.deviceIntents });
    const [isNoiseCancellationEnabled, setNoiseCancellation] = useState(noiseCancellation);
    const [activeVideoEffectsCount, setVideoEffects] = useState(0);
    const [selectedAudioInputDeviceId, setSelectedAudioInputDeviceId] = useState(picks.audio);
    const [selectedVideoInputDeviceId, setSelectedVideoInputDeviceId] = useState(picks.video);
    const [selectedAudioOutputDeviceId, setSelectedAudioOutputDeviceId] = useState<string>();
    const ensureProducerTransportRef = useRef<(() => Promise<unknown>) | null>(null);
    const republishScreenShareRef = useRef<ReturnType<typeof useMeetSocket>["republishScreenShare"] | null>(null);
    const getVideoPublishTrackRef = useRef(null);
    const connectionQualityRef = useRef(null);
    const [mediaQualitySettings, setMediaQualitySettings] = useState(DEFAULT_MEDIA_QUALITY_SETTINGS);
    const mediaQualitySettingsRef = useRef(mediaQualitySettings);
    const [isCameraHeldBack, setCameraHeldBack] = useState(false);
    const [isBackgroundReady, setBackgroundReady] = useState(false);
    const hidesRoomRef = useRef(hidesRoom);
    world.background = !hidesRoom ? "none" : isBackgroundReady ? "ready" : "loading";
    const effectsActive = world.background === "none" ? activeVideoEffectsCount > 0 : isBackgroundReady;
    const rawCamera =
      (state.localStream?.getVideoTracks().find((track) => track.readyState === "live") as unknown as FakeTrack | undefined) ?? null;
    useEffect(() => {
      if (!effectsActive || !rawCamera) return;
      const canvas = {
        captureStream: () => new FakeStream([world.track("video", "effects")]),
      } as unknown as HTMLCanvasElement;
      let output: MediaStreamTrack;
      try {
        [output] = captureHeldCanvas(canvas, 30, captureGeneration()).getVideoTracks();
      } catch {
        return;
      }
      refs.processedVideoTrackRef.current = output;
      return () => {
        output.stop();
        if (refs.processedVideoTrackRef.current === output) refs.processedVideoTrackRef.current = null;
      };
    }, [effectsActive, rawCamera, refs.processedVideoTrackRef]);
    const getVideoPublishTrack = (stream?: MediaStream | null) => {
      const raw =
        stream?.getVideoTracks().find((track) => track.readyState === "live") ??
        refs.localStreamRef.current?.getVideoTracks().find((track) => track.readyState === "live") ??
        null;
      const processed = refs.processedVideoTrackRef.current;
      if (effectsActive && raw && processed?.readyState === "live") return processed;
      return hidesRoom ? null : raw;
    };
    (getVideoPublishTrackRef as { current: unknown }).current = getVideoPublishTrack;

    const media = useMeetMedia(
      withDefaults({
        ...state,
        isObserverMode: false,
        deviceIntents: refs.deviceIntents,
        cameraSessionRef: refs.cameraSessionRef,
        isEnteringMeeting: state.connectionState === "waiting",
        cameraDisabled: false,
        microphoneUnmuteDisabled: false,
        cameraEnableDisabled: false,
        selectedAudioInputDeviceId,
        setSelectedAudioInputDeviceId,
        selectedAudioOutputDeviceId,
        setSelectedAudioOutputDeviceId,
        selectedVideoInputDeviceId,
        setSelectedVideoInputDeviceId,
        isNoiseCancellationEnabled,
        videoQualityRef: refs.videoQualityRef,
        mediaQualitySettings,
        isCameraHeldBack,
        mediaQualitySettingsRef,
        webcamCodecPolicyRef: refs.webcamCodecPolicyRef,
        dataSaverMode: false,
        activeVideoEffectsCount,
        shouldUsePreferredVideoPublishTrack: effectsActive || hidesRoom,
        hidesRoomRef,
        isAwaitingBackground: world.background === "loading" && !state.isCameraOff && rawCamera !== null,
        getVideoPublishTrackRef,
        socketRef: refs.socketRef,
        deviceRef: refs.deviceRef,
        producerTransportRef: refs.producerTransportRef,
        ensureProducerTransportRef,
        republishScreenShareRef,
        audioProducerRef: refs.audioProducerRef,
        videoProducerRef: refs.videoProducerRef,
        screenProducerRef: refs.screenProducerRef,
        screenAudioProducerRef: refs.screenAudioProducerRef,
        screenShareStreamRef: refs.screenShareStreamRef,
        screenShareCaptureControllerRef: refs.screenShareCaptureControllerRef,
        intentionalLocalProducerCloseIdsRef: refs.intentionalLocalProducerCloseIdsRef,
        localStreamRef: refs.localStreamRef,
        connectionQualityRef,
        intentionalTrackStopsRef: refs.intentionalTrackStopsRef,
        permissionHintTimeoutRef: refs.permissionHintTimeoutRef,
        audioContextRef: refs.audioContextRef,
        mediaRecoveryBlockedRef: refs.reconnectInFlightRef,
      }) as unknown as Parameters<typeof useMeetMedia>[0],
    );

    const socketApi = useMeetSocket(
      withDefaults({
        ...state,
        refs,
        isAdmin: false,
        userId: "viewer#session",
        user: VIEWER,
        getJoinInfo: () => askToJoin(false),
        earlyConnections,
        requestInviteCode,
        joinMode: "meeting",
        displayNameInput: "Viewer",
        selectedVideoInputDeviceId,
        getVideoPublishTrack,
        hidesRoomRef,
        videoQualityRef: refs.videoQualityRef,
        mediaQualitySettingsRef,
        activeVideoEffectsCount,
        connectionQualityRef,
        dataSaverMode: false,
        audioOnlyMode: audioOnly,
        isTtsDisabled: false,
        updateVideoQualityRef: media.updateVideoQualityRef,
        requestMediaPermissions: media.requestMediaPermissions,
        requestAudioProducerRecovery: media.requestAudioProducerRecovery,
        applyMicrophoneChoice: media.applyMicrophoneChoice,
        requestCameraProducerRecovery: media.requestCameraProducerRecovery,
        runCameraTrackOperation: media.runCameraTrackOperation,
        prepareAudioPublishTrack: media.prepareAudioPublishTrack,
        stopLocalTrack: media.stopLocalTrack,
        handleLocalTrackEnded: media.handleLocalTrackEnded,
        playNotificationSound: noop,
        primeAudioOutput: noop,
        chat: {
          setChatMessages: noop,
          setChatOverlayMessages: noop,
          setUnreadCount: noop,
          isChatOpenRef: { current: false },
        },
        prewarm: { io, Device, isReady: true },
        bypassMediaPermissions: false,
      }) as unknown as Parameters<typeof useMeetSocket>[0],
    );

    useEffect(() => {
      ensureProducerTransportRef.current = socketApi.ensureProducerTransport as () => Promise<unknown>;
      republishScreenShareRef.current = socketApi.republishScreenShare;
    }, [socketApi.ensureProducerTransport, socketApi.republishScreenShare]);

    rig = {
      refs,
      state,
      media,
      socket: socketApi,
      selected: { audio: selectedAudioInputDeviceId, video: selectedVideoInputDeviceId, speaker: selectedAudioOutputDeviceId },
      switchDevice: (kind, deviceId) => {
        if (kind === "audio") return media.handleAudioInputDeviceChange(deviceId);
        setSelectedVideoInputDeviceId(deviceId);
        return media.handleVideoInputDeviceChange(deviceId);
      },
      setNoiseCancellation,
      setVideoEffects,
      setCameraSettings: (camera) => {
        const next = { ...mediaQualitySettingsRef.current, camera };
        mediaQualitySettingsRef.current = next;
        setMediaQualitySettings(next);
      },
      setCameraHeldBack,
      setBackgroundReady,
    };
    return null;
  }

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  await act(async () => {
    root.render(createElement(Client));
  });

  const settle = async (turns = 12) => {
    for (let turn = 0; turn < turns || world.roundTripsInFlight > 0; turn += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  const tick = async (delay: number) => {
    skippedMs += delay;
    const isDue = (entry: { delay: number }) => entry.delay === delay || (entry.delay === CAMERA_CHECK_MS && delay > CAMERA_CHECK_MS);
    [...intervals.values()].filter(isDue).forEach((entry) => entry.callback());
    await settle();
  };

  const unmount = () => {
    act(() => root.unmount());
    host.remove();
    nowSpy.mockRestore();
    setIntervalSpy.mockRestore();
    clearIntervalSpy.mockRestore();
  };

  return { rig: () => rig, socket, dispatch, io, early, earlyConnections, settle, tick, unmount };
};

export type InCallRig = Awaited<ReturnType<typeof createInCallRig>>;

const reachableTracks = (world: World, rig: RigApi) => {
  const reachable = new Set<FakeTrack>();
  const add = (track: FakeTrack | null | undefined) => {
    if (!track || reachable.has(track)) return;
    reachable.add(track);
    add(getNoiseCancellationSourceTrack(track as unknown as MediaStreamTrack) as unknown as FakeTrack | null);
  };
  (rig.refs.localStreamRef.current?.getTracks() ?? []).forEach((track) => add(track as unknown as FakeTrack));
  world.producers.filter((producer) => !producer.closed).forEach((producer) => add(producer.track));
  add(rig.refs.processedVideoTrackRef.current as unknown as FakeTrack | null);
  return reachable;
};

export const unwanted = (world: World, rig: RigApi): string[] => {
  const intents = rig.refs.deviceIntents.get();
  const problems: string[] = [];
  const reachable = reachableTracks(world, rig);
  const live = world.tracks.filter((track) => track.readyState === "live");
  live.forEach((track) => {
    if (!reachable.has(track)) problems.push(`orphan live ${track.kind} track ${track.id}`);
  });
  const openProducers = world.producers.filter((producer) => !producer.closed);
  (["audio", "video"] as const).forEach((kind) => {
    const open = openProducers.filter((producer) => producer.kind === kind && producer.appData.type !== "screen");
    if (open.length > 1) problems.push(`${open.length} open ${kind} producers: ${open.map((producer) => producer.id).join(", ")}`);
  });
  const openOnSfu = [...world.sfu.entries()].filter(([, producer]) => !producer.closed && producer.type !== "screen");
  openOnSfu.forEach(([id, producer]) => {
    const local = openProducers.find((candidate) => candidate.id === id);
    if (!local) problems.push(`the SFU still has ${producer.kind} producer ${id} that this client closed`);
    else if (local.paused !== producer.paused && producer.kind === "audio") {
      problems.push(`audio producer ${id} is ${local.paused ? "paused" : "live"} here but ${producer.paused ? "paused" : "live"} on the SFU`);
    }
  });
  const liveCameras = live.filter((track) => track.kind === "video" && track.source === "device");
  if (liveCameras.length > 1) problems.push(`${liveCameras.length} live cameras: ${liveCameras.map((track) => track.id).join(", ")}`);
  const streamCameras = new Set((rig.refs.localStreamRef.current?.getVideoTracks() ?? []) as unknown as FakeTrack[]);
  const processed = rig.refs.processedVideoTrackRef.current as unknown as FakeTrack | null;
  const showsCamera = [...streamCameras].some((track) => track.readyState === "live");
  openProducers
    .filter((producer) => producer.kind === "video" && producer.appData.type !== "screen")
    .forEach((producer) => {
      const sent = producer.track;
      if (!sent || sent.readyState !== "live") return;
      const agrees =
        streamCameras.has(sent) ||
        (sent === processed && showsCamera) ||
        (sent.source === "clone" && sent.origin !== null && streamCameras.has(sent.origin));
      if (!agrees) problems.push(`camera producer ${producer.id} sends ${sent.id} but the local stream shows ${[...streamCameras].map((track) => track.id).join(", ") || "no camera"}`);
    });
  if (!intents.video.chosen) {
    live
      .filter((track) => track.kind === "video" && track.source !== "screen")
      .forEach((track) => problems.push(`camera is off but ${track.id} is live`));
    openProducers
      .filter((producer) => producer.kind === "video" && producer.appData.type !== "screen")
      .forEach((producer) => problems.push(`camera is off but camera producer ${producer.id} is open`));
  }
  if (!intents.audio.chosen) {
    live
      .filter((track) => track.kind === "audio" && track.enabled)
      .forEach((track) => problems.push(`microphone is off but ${track.id} is enabled`));
    openProducers
      .filter((producer) => producer.kind === "audio" && !producer.paused)
      .forEach((producer) => problems.push(`microphone is off but audio producer ${producer.id} is unpaused`));
    openOnSfu
      .filter(([, producer]) => producer.kind === "audio" && !producer.paused)
      .forEach(([id]) => problems.push(`microphone is off but the SFU has audio producer ${id} live`));
  }
  if (world.background !== "none") {
    world.sent
      .filter(({ kind, source }) => kind === "video" && (source === "device" || source === "clone"))
      .forEach(({ producer }) => problems.push(`camera producer ${producer} sent the room the background hides`));
  }
  world.contexts
    .filter((context) => context.state !== "closed")
    .forEach((context, index) => {
      if (!context.outputs.some((track) => track.readyState === "live" && reachable.has(track))) {
        problems.push(`orphan open audio context ${index}`);
      }
    });
  return problems;
};

export const notLive = (world: World, rig: RigApi): string[] => {
  if (rig.state.connectionState !== "joined") return [];
  const intents = rig.refs.deviceIntents.get();
  const problems: string[] = [];
  const open = world.producers.filter((producer) => !producer.closed && producer.appData.type !== "screen");
  const sending = (kind: Kind) =>
    open.filter((producer) => {
      const onSfu = world.sfu.get(producer.id);
      return (
        producer.kind === kind &&
        !producer.paused &&
        producer.track?.readyState === "live" &&
        producer.track.enabled &&
        onSfu !== undefined &&
        !onSfu.closed &&
        !onSfu.paused
      );
    });
  if (intents.audio.chosen && sending("audio").length !== 1) {
    problems.push(`the microphone is on but ${sending("audio").length} audio producers are sending`);
  }
  if (intents.video.chosen && world.background !== "loading" && sending("video").length !== 1) {
    problems.push(`the camera is on but ${sending("video").length} camera producers are sending`);
  }
  return problems;
};

export const cameraOffButLive = (world: World, rig: RigApi): string[] =>
  rig.refs.deviceIntents.get().video.chosen
    ? []
    : world.tracks
        .filter((track) => track.kind === "video" && track.source !== "screen" && track.readyState === "live")
        .map((track) => `camera is off but ${track.id} is still live`);

export const leftAfterEnd = (world: World): string[] => [
  ...world.tracks.filter((track) => track.readyState === "live").map((track) => `live ${track.kind} track ${track.id}`),
  ...world.producers.filter((producer) => !producer.closed).map((producer) => `open producer ${producer.id}`),
  ...world.contexts.filter((context) => context.state !== "closed").map((_context, index) => `open audio context ${index}`),
];
