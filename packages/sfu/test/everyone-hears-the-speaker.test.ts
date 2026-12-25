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

const HEADER_BYTES = 12;
const PACKETS = 20;

let worker: Worker;
let router: Router;

beforeAll(async () => {
  worker = await createWorker({ logLevel: "none" });
  router = await worker.createRouter({
    mediaCodecs: [{ kind: "audio", mimeType: "audio/opus", clockRate: 48_000, channels: 2 }],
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
      activeConclaveAnswers: new Map(),
      adminHandlersRegistered: false,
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
  const { error: publishError, producerId } = await speaker.ask("produce", {
    kind: "audio",
    rtpParameters: {
      codecs: [{ mimeType: "audio/opus", payloadType: 111, clockRate: 48_000, channels: 2 }],
      encodings: [{ ssrc: 4242 }],
    },
    appData: { type: "webcam" },
  });
  expect(publishError).toBeUndefined();

  let sequence = 0;
  const speak = (): string[] => {
    const words: string[] = [];
    for (let index = 0; index < PACKETS; index += 1) {
      sequence += 1;
      const word = `word ${sequence}`;
      const packet = Buffer.alloc(HEADER_BYTES + word.length);
      packet.writeUInt8(0x80, 0);
      packet.writeUInt8(111, 1);
      packet.writeUInt16BE(sequence, 2);
      packet.writeUInt32BE(sequence * 960, 4);
      packet.writeUInt32BE(4242, 8);
      packet.write(word, HEADER_BYTES);
      room.getActiveProducerById(producerId)?.send(packet);
      words.push(word);
    }
    return words;
  };

  const listen = async (seat: ReturnType<typeof join>) => {
    const transport = await router.createDirectTransport();
    seat.client.consumerTransport = transport as unknown as WebRtcTransport;
    const { error, id: consumerId } = await seat.ask("consume", {
      producerId,
      rtpCapabilities: router.rtpCapabilities,
    });
    expect(error).toBeUndefined();
    const heard: string[] = [];
    seat.client.getConsumerById(consumerId)?.on("rtp", (packet) => {
      heard.push(/word \d+/.exec(packet.toString("latin1"))?.[0] ?? "");
    });
    return { ...seat, consumerId, heard, transport };
  };

  return { join, listen, speak };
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
});
