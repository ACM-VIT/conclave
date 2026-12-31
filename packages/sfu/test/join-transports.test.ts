import { createWorker } from "mediasoup";
import type { Router, WebRtcServer, Worker } from "mediasoup/types";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Room } from "../config/classes/Room.js";
import { config } from "../config/config.js";
import { LocalRoomRegistry } from "../server/roomRegistry.js";
import type { SfuAuthPayload } from "../server/socket/auth.js";
import { createConnectionContext } from "../server/socket/context.js";
import { registerJoinRoomHandler } from "../server/socket/handlers/joinRoom.js";
import { registerMediaHandlers } from "../server/socket/handlers/mediaHandlers.js";
import { registerTransportHandlers } from "../server/socket/handlers/transportHandlers.js";
import { createSfuState } from "../server/state.js";
import { getOrCreateWebinarRoomConfig } from "../server/webinar.js";

type TransportAnswer = { id: string; iceCandidates: { ip: string; address: string }[]; producerIds: { audio: string; video: string } };
type Answer = {
  error?: string;
  status?: string;
  id?: string;
  producerId?: string;
  transports?: { producer?: TransportAnswer; consumer?: { id: string } };
};
type Handler = (...args: unknown[]) => unknown;

const OPUS = {
  codecs: [{ mimeType: "audio/opus", payloadType: 111, clockRate: 48_000, channels: 2 }],
  encodings: [{ ssrc: 1111 }],
};
const VP8 = {
  codecs: [{ mimeType: "video/VP8", payloadType: 96, clockRate: 90_000 }],
  encodings: [{ ssrc: 2222 }],
};

let worker: Worker;
let router: Router;
let webRtcServer: WebRtcServer;

beforeAll(async () => {
  worker = await createWorker({ logLevel: "none" });
  router = await worker.createRouter({ mediaCodecs: config.routerMediaCodecs });
  webRtcServer = await worker.createWebRtcServer({ listenInfos: [{ protocol: "udp", ip: "127.0.0.1", port: 0 }] });
});

afterAll(() => {
  worker.close();
});

const quiet = { emit: vi.fn(), except: () => quiet };
const io = { to: () => quiet, in: () => ({ disconnectSockets: vi.fn() }) } as unknown as SocketIOServer;

const openRoom = () => {
  const state = createSfuState({
    roomRegistry: new LocalRoomRegistry({ instanceId: "sfu", instanceUrl: "http://localhost", ttlMs: 45_000 }),
  });
  const room = new Room({ id: "room", clientId: "conclave", workerPid: null, router, webRtcServer });
  state.rooms.set(room.channelId, room);
  const connect = (user: SfuAuthPayload) => {
    const handlers = new Map<string, Handler>();
    const socket = {
      id: `socket-${user.sessionId}`,
      data: { user: { clientId: "conclave", ...user } },
      connected: true,
      on: (event: string, handler: Handler) => handlers.set(event, handler),
      emit: vi.fn(),
      join: vi.fn(),
      leave: vi.fn(),
      disconnect: vi.fn(),
      to: () => quiet,
    } as unknown as Socket;
    const context = createConnectionContext(io, socket, state);
    registerJoinRoomHandler(context);
    registerTransportHandlers(context);
    registerMediaHandlers(context);
    const ask = (event: string, ...data: unknown[]) =>
      new Promise<Answer>((resolve) => void handlers.get(event)?.(...data, resolve));
    return { ask, context };
  };
  const host = () => connect({ userId: "host", sessionId: "h", isForcedHost: true });
  return { room, state, connect, host };
};

const publish = (
  { ask }: ReturnType<ReturnType<typeof openRoom>["connect"]>,
  transportId: string,
  kind: "audio" | "video",
  producerId?: string,
) =>
  ask("produce", {
    transportId,
    kind,
    rtpParameters: kind === "audio" ? OPUS : VP8,
    appData: { type: "webcam" },
    ...(producerId === undefined ? {} : { producerId }),
  });

describe("a join that asks for its transports", () => {
  it("is answered with both, and publishes mic and camera under the ids it was given", async () => {
    const { room, host } = openRoom();
    const person = host();
    const { transports, status } = await person.ask("joinRoom", {
      roomId: "room",
      transports: { producer: true, consumer: true },
    });
    expect(status).toBe("joined");
    const producer = transports!.producer!;
    expect(transports?.consumer?.id).toBe(person.context.currentClient?.consumerTransport?.id);
    const [audio, video] = await Promise.all([
      publish(person, producer.id, "audio", producer.producerIds.audio),
      publish(person, producer.id, "video", producer.producerIds.video),
    ]);
    expect([audio.producerId, video.producerId]).toEqual([producer.producerIds.audio, producer.producerIds.video]);
    expect(room.getAllProducers().map(({ producerId }) => producerId).sort()).toEqual(
      Object.values(producer.producerIds).sort(),
    );
  });

  it("lets each given id be used once, for its own kind, on its own transport", async () => {
    const { host } = openRoom();
    const person = host();
    const { transports } = await person.ask("joinRoom", { roomId: "room", transports: { producer: true } });
    const { id, producerIds } = transports!.producer!;
    expect(await publish(person, id, "video", producerIds.audio)).toEqual({ error: "Unknown producer ID" });
    expect(await publish(person, id, "audio", "an-id-of-my-own")).toEqual({ error: "Unknown producer ID" });
    expect(await publish(person, id, "audio", producerIds.audio)).toEqual({ producerId: producerIds.audio });
    expect(await publish(person, id, "audio", producerIds.audio)).toEqual({ error: "Unknown producer ID" });
    const replacement = await person.ask("createProducerTransport");
    expect(await publish(person, replacement.id!, "video", producerIds.video)).toEqual({ error: "Unknown producer ID" });
    expect((await publish(person, replacement.id!, "video")).producerId).toBeTruthy();
  });

  it("gives the phone, which does not ask, no transports and its own two requests", async () => {
    const { host } = openRoom();
    const person = host();
    const answer = await person.ask("joinRoom", { roomId: "room" });
    expect(answer.status).toBe("joined");
    expect(answer).not.toHaveProperty("transports");
    const { id } = await person.ask("createProducerTransport");
    expect((await person.ask("createConsumerTransport")).id).toBeTruthy();
    expect((await publish(person, id!, "audio")).producerId).toBeTruthy();
  });

  it("gives someone who is still knocking nothing to send or receive with", async () => {
    const { room, host, connect } = openRoom();
    await host().ask("joinRoom", { roomId: "room" });
    room.setLocked(true);
    const guest = connect({ userId: "guest-1", sessionId: "g" });
    const answer = await guest.ask("joinRoom", { roomId: "room", transports: { producer: true, consumer: true } });
    expect(answer.status).toBe("waiting");
    expect(answer).not.toHaveProperty("transports");
    expect(guest.context.currentClient).toBeNull();
  });

  it("gives a webinar attendee a way to watch and no way to publish", async () => {
    const { room, state, host, connect } = openRoom();
    await host().ask("joinRoom", { roomId: "room" });
    Object.assign(getOrCreateWebinarRoomConfig(state.webinarConfigs, room.channelId), { enabled: true, publicAccess: true });
    state.webinarLinks.set("town-hall", { roomChannelId: room.channelId, roomId: "room", clientId: "conclave" });
    const attendee = connect({ userId: "guest-2", sessionId: "w", joinMode: "webinar_attendee" });
    const { status, transports, error } = await attendee.ask("joinRoom", {
      roomId: "town-hall",
      transports: { producer: true, consumer: true },
    });
    expect({ status, error }).toEqual({ status: "joined" });
    expect(transports?.producer).toBeUndefined();
    expect(transports?.consumer?.id).toBeTruthy();
  });

  it("is answered with the one that is ready when the other takes too long", async () => {
    const { room, host } = openRoom();
    const create = room.createWebRtcTransport.bind(room);
    let finish = () => {};
    const slow = new Promise<void>((resolve) => (finish = resolve));
    const late: Awaited<ReturnType<typeof create>>[] = [];
    room.createWebRtcTransport = async (direction) => {
      if (direction === "producer") return create(direction);
      await slow;
      const transport = await create(direction);
      late.push(transport);
      return transport;
    };
    const person = host();
    const { transports } = await person.ask("joinRoom", {
      roomId: "room",
      transports: { producer: true, consumer: true },
    });
    expect(transports?.consumer).toBeUndefined();
    expect(transports?.producer?.id).toBe(person.context.currentClient?.producerTransport?.id);
    finish();
    await vi.waitFor(() => expect(late[0]?.closed).toBe(true));
    expect(person.context.currentClient?.consumerTransport ?? null).toBeNull();
  });

  it("names each address the way phones read it and the way browsers do", async () => {
    const person = openRoom().host();
    const { transports } = await person.ask("joinRoom", { roomId: "room", transports: { producer: true } });
    const candidates = transports?.producer?.iceCandidates ?? [];
    expect(candidates).not.toHaveLength(0);
    for (const { ip, address } of candidates) expect({ ip, address }).toEqual({ ip: "127.0.0.1", address: "127.0.0.1" });
  });

  it("still lets the person in when the transports cannot be made", async () => {
    const { room, host } = openRoom();
    room.createWebRtcTransport = async () => {
      throw new Error("the worker is stuck");
    };
    const answer = await host().ask("joinRoom", { roomId: "room", transports: { producer: true, consumer: true } });
    expect(answer).toMatchObject({ status: "joined", transports: {} });
  });
});
