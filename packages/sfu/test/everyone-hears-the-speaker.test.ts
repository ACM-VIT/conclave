import { randomUUID } from "node:crypto";
import { createWorker } from "mediasoup";
import type { Router, WebRtcTransport, Worker } from "mediasoup/types";
import type { Socket } from "socket.io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, type ClientMode } from "../config/classes/Client.js";
import { Room } from "../config/classes/Room.js";
import type { ConnectionContext } from "../server/socket/context.js";
import { registerMediaHandlers } from "../server/socket/handlers/mediaHandlers.js";
import { createSfuState } from "../server/state.js";

type Answer = { id: string; producerId: string; error?: string; success?: boolean };
type Handler = (data: unknown, callback: (answer: Answer) => void) => Promise<void>;

const PACKETS = 20;
const OPUS = { mimeType: "audio/opus", payloadType: 111, clockRate: 48_000, channels: 2 };
const VP8 = { mimeType: "video/VP8", payloadType: 96, clockRate: 90_000 };
const VP8_KEY_FRAME = [0x10, 0x00];

const rtpPacket = (payloadType: number, ssrc: number, sequence: number, payload: Buffer): Buffer => {
  const header = Buffer.alloc(12);
  header.writeUInt8(0x80, 0);
  header.writeUInt8(payloadType, 1);
  header.writeUInt16BE(sequence, 2);
  header.writeUInt32BE(sequence * 960, 4);
  header.writeUInt32BE(ssrc, 8);
  return Buffer.concat([header, payload]);
};

let worker: Worker;
let router: Router;

beforeAll(async () => {
  worker = await createWorker({ logLevel: "none" });
  router = await worker.createRouter({
    mediaCodecs: [
      { kind: "audio", mimeType: "audio/opus", clockRate: 48_000, channels: 2 },
      { kind: "video", mimeType: "video/VP8", clockRate: 90_000 },
    ],
  });
});

afterAll(() => {
  worker.close();
});

const startCall = async () => {
  const room = new Room({ id: randomUUID(), clientId: "conclave", workerPid: null, router });
  const state = createSfuState({ isDraining: false });
  state.rooms.set(room.channelId, room);

  const join = (id: string, mode: ClientMode = "participant") => {
    const handlers = new Map<string, Handler>();
    const socket = {
      connected: true,
      emit: vi.fn(),
      on: (event: string, handler: Handler) => handlers.set(event, handler),
    } as unknown as Socket;
    const client = new Client({ id, socket, mode });
    room.addClient(client);
    registerMediaHandlers({
      socket,
      io: {} as ConnectionContext["io"],
      state,
      currentRoom: room,
      currentClient: client,
      pendingRoomId: null,
      pendingRoomChannelId: null,
      pendingUserKey: null,
      currentUserKey: null,
      unfinishedConclaveAnswers: new Map(),
      adminListenersBound: false,
      joinAttempts: 0,
    });
    const ask = (event: string, data: object) =>
      new Promise<Answer>((resolve) => {
        void handlers.get(event)?.(data, resolve);
      });
    return { ask, client };
  };

  const speaker = join("speaker");
  speaker.client.producerTransport = (await router.createDirectTransport()) as unknown as WebRtcTransport;
  const publish = async (kind: "audio" | "video", codec: object, ssrcs: number[]): Promise<string> => {
    const { error, producerId } = await speaker.ask("produce", {
      kind,
      rtpParameters: { codecs: [codec], encodings: ssrcs.map((ssrc) => ({ ssrc })) },
      appData: { type: "webcam" },
    });
    expect(error).toBeUndefined();
    return producerId;
  };
  const send = (producerId: string, packet: Buffer) => room.getActiveProducerById(producerId)?.send(packet);

  const microphone = await publish("audio", OPUS, [4242]);
  let sequence = 0;
  const speak = (): string[] =>
    Array.from({ length: PACKETS }, () => {
      sequence += 1;
      const word = `word ${sequence}`;
      send(microphone, rtpPacket(OPUS.payloadType, 4242, sequence, Buffer.from(word)));
      return word;
    });

  const turnOnCamera = async () => {
    const layers = ["small", "large"].map((name, index) => ({ name, ssrc: 7000 + index }));
    const camera = await publish("video", VP8, layers.map(({ ssrc }) => ssrc));
    let frame = 0;
    const film = () => {
      frame += 1;
      for (const { name, ssrc } of layers) {
        send(camera, rtpPacket(VP8.payloadType, ssrc, frame, Buffer.from([...VP8_KEY_FRAME, ...Buffer.from(`frame ${name}`)])));
      }
    };
    return { camera, film };
  };

  const receive = async (seat: ReturnType<typeof join>, producerId: string) => {
    const { error, id: consumerId } = await seat.ask("consume", {
      producerId,
      rtpCapabilities: router.rtpCapabilities,
    });
    expect(error).toBeUndefined();
    const received: string[] = [];
    seat.client.getConsumerById(consumerId)?.on("rtp", (packet) => {
      received.push(/(word|frame) \w+/.exec(packet.toString("latin1"))?.[0] ?? "");
    });
    return { consumerId, received };
  };
  const listen = async (seat: ReturnType<typeof join>) => {
    const transport = await router.createDirectTransport();
    seat.client.consumerTransport = transport as unknown as WebRtcTransport;
    const { consumerId, received: heard } = await receive(seat, microphone);
    return { ...seat, consumerId, heard, transport };
  };

  return { join, listen, receive, speak, turnOnCamera };
};

describe("a speaker in a call", () => {
  it("is heard by every listener, none of whom asked for the audio to start", async () => {
    const call = await startCall();
    const listeners = await Promise.all(["ana", "ben", "cai", "dee"].map((id) => call.listen(call.join(id))));
    const attendee = await call.listen(call.join("attendee", "webinar_attendee"));

    const words = call.speak();

    for (const listener of [...listeners, attendee]) {
      await vi.waitFor(() => expect(listener.heard).toEqual(words));
    }
  });

  it("is heard again by a listener whose receiving side was rebuilt, and still by the others", async () => {
    const call = await startCall();
    const steady = await call.listen(call.join("ana"));
    const before = await call.listen(call.join("ben"));
    const early = call.speak();
    await vi.waitFor(() => expect(before.heard).toEqual(early));

    before.transport.close();
    const after = await call.listen(before);
    const late = call.speak();

    await vi.waitFor(() => expect(after.heard).toEqual(late));
    await vi.waitFor(() => expect(steady.heard).toEqual([...early, ...late]));
  });

  it.each([
    { name: "a pause", pause: { paused: true } },
    { name: "a pause that also sets a priority", pause: { paused: true, priority: 100 } },
  ])("is heard by a listener whose resume overtakes $name", async ({ pause }) => {
    const call = await startCall();
    const listener = await call.listen(call.join("ana"));

    const paused = listener.ask("setConsumerPreferences", { consumerId: listener.consumerId, ...pause });
    const resumed = listener.ask("resumeConsumer", { consumerId: listener.consumerId });
    expect(await Promise.all([paused, resumed])).toEqual([
      expect.objectContaining({ success: true }),
      expect.objectContaining({ success: true }),
    ]);
    const words = call.speak();

    await vi.waitFor(() => expect(listener.heard).toEqual(words));
  });

  it("is heard by a listener whose resume overtakes a pause further down a batch", async () => {
    const call = await startCall();
    const listener = await call.listen(call.join("ana"));
    const { camera } = await call.turnOnCamera();
    const picture = await call.receive(listener, camera);

    const batch = listener.ask("setConsumerPreferencesBatch", {
      updates: [
        { consumerId: picture.consumerId, priority: 100 },
        { consumerId: listener.consumerId, paused: true },
      ],
    });
    const resumed = listener.ask("resumeConsumer", { consumerId: listener.consumerId });
    expect(await Promise.all([batch, resumed])).toEqual([
      expect.objectContaining({ success: true }),
      expect.objectContaining({ success: true }),
    ]);
    const words = call.speak();

    await vi.waitFor(() => expect(listener.heard).toEqual(words));
  });

  it("is silent when a batch ends by pausing the same listener, and keeps the priority set before", async () => {
    const call = await startCall();
    const listener = await call.listen(call.join("ana"));
    const { consumerId } = listener;

    const batch = await listener.ask("setConsumerPreferencesBatch", {
      updates: [
        { consumerId, priority: 100, paused: false },
        { consumerId: ` ${consumerId} `, paused: true },
      ],
    });
    call.speak();
    const resumed = await listener.ask("resumeConsumer", { consumerId });
    expect(resumed).toMatchObject({ success: true });
    const words = call.speak();

    await vi.waitFor(() => expect(listener.heard).toEqual(words));
    expect(batch).toMatchObject({
      success: true,
      results: [
        { success: true, consumerId, paused: false, priority: 100 },
        { success: true, consumerId, paused: true, priority: 100 },
      ],
    });
  });

  it("is silent for a listener whose pause follows a resume that also sets a priority", async () => {
    const call = await startCall();
    const listener = await call.listen(call.join("ana"));
    const { consumerId } = listener;

    const answers = await Promise.all([
      listener.ask("setConsumerPreferences", { consumerId, priority: 180, paused: false }),
      listener.ask("setConsumerPreferences", { consumerId, paused: true }),
    ]);
    call.speak();
    await listener.ask("resumeConsumer", { consumerId });
    const words = call.speak();

    await vi.waitFor(() => expect(listener.heard).toEqual(words));
    expect(answers).toEqual([
      expect.objectContaining({ paused: false, priority: 180 }),
      expect.objectContaining({ paused: true, priority: 180 }),
    ]);
  });

  it.each([
    { name: "before", updates: [{ priority: 999 }, { paused: false }], refused: 0 },
    { name: "after", updates: [{ paused: false }, { priority: 999 }], refused: 1 },
  ])("is heard again when a batch holds a refused update $name the resume", async ({ updates, refused }) => {
    const call = await startCall();
    const listener = await call.listen(call.join("ana"));
    const { consumerId } = listener;
    await listener.ask("setConsumerPreferences", { consumerId, paused: true });

    const batch = await listener.ask("setConsumerPreferencesBatch", {
      updates: updates.map((update) => ({ consumerId, ...update })),
    });
    const words = call.speak();

    await vi.waitFor(() => expect(listener.heard).toEqual(words));
    expect(batch).toMatchObject({
      results: updates.map((_, index) =>
        index === refused ? { error: "Invalid consumer priority" } : { success: true, paused: false },
      ),
    });
  });

  it("is seen again, on the layer asked for, when a resume overtakes a pause that picks one", async () => {
    const call = await startCall();
    const viewer = await call.listen(call.join("ana"));
    const { camera, film } = await call.turnOnCamera();
    const { consumerId, received } = await call.receive(viewer, camera);
    for (let shot = 0; shot < 3; shot += 1) film();

    await Promise.all([
      viewer.ask("setConsumerPreferences", { consumerId, preferredLayers: { spatialLayer: 0 }, paused: true }),
      viewer.ask("resumeConsumer", { consumerId, requestKeyFrame: true }),
    ]);

    await vi.waitFor(() => {
      film();
      expect(received.length).toBeGreaterThan(3);
    });
    expect(new Set(received)).toEqual(new Set(["frame small"]));
  });

  it("is seen on the large layer when a viewer shrinks and pauses the picture, then takes it back", async () => {
    const call = await startCall();
    const viewer = await call.listen(call.join("ana"));
    const { camera, film } = await call.turnOnCamera();
    const { consumerId, received } = await call.receive(viewer, camera);
    for (let shot = 0; shot < 3; shot += 1) film();

    const answers = await Promise.all([
      viewer.ask("setConsumerPreferences", { consumerId, preferredLayers: { spatialLayer: 0 }, priority: 8, paused: true }),
      viewer.ask("setConsumerPreferences", { consumerId, preferredLayers: { spatialLayer: 1 }, priority: 180, paused: false }),
    ]);

    expect(answers[1]).toMatchObject({ paused: false, priority: 180, preferredLayers: { spatialLayer: 1 } });
    await vi.waitFor(() => {
      film();
      expect(received).toContain("frame large");
    });
  });
});
