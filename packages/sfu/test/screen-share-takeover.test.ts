import { randomUUID } from "node:crypto";
import { createWorker } from "mediasoup";
import type { Router, WebRtcTransport, Worker } from "mediasoup/types";
import type { Server, Socket } from "socket.io";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "../config/classes/Client.js";
import { Room } from "../config/classes/Room.js";
import { registerMediaHandlers } from "../server/socket/handlers/mediaHandlers.js";
import { createSfuState } from "../server/state.js";

type Presenter = { userId: string; displayName: string };
type Answer = { producerId?: string; error?: string; presenter?: Presenter };
type Sent = { producerId?: string; replacedBy?: Presenter };
type Handler = (data: unknown, callback: (answer: Answer) => void) => Promise<void>;

const VP8 = { mimeType: "video/VP8", payloadType: 96, clockRate: 90_000 };
const OPUS = { mimeType: "audio/opus", payloadType: 111, clockRate: 48_000, channels: 2 };

let worker: Worker;
let router: Router;
let nextSsrc = 1000;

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

const startCall = async (...names: string[]) => {
  const room = new Room({ id: randomUUID(), clientId: "conclave", workerPid: null, router });
  const state = createSfuState({ isDraining: false });
  state.rooms.set(room.channelId, room);
  const io = { to: () => ({ emit: vi.fn() }) } as unknown as Server;

  const people = names.map(async (name) => {
    const handlers = new Map<string, Handler>();
    const sent: [event: string, payload: Sent][] = [];
    const payloadsOf = (wanted: string) =>
      sent.filter(([event]) => event === wanted).map(([, payload]) => payload);
    const socket = {
      connected: true,
      emit: (event: string, payload: Sent) => sent.push([event, payload]),
      to: () => ({ emit: vi.fn() }),
      on: (event: string, handler: Handler) => handlers.set(event, handler),
    } as unknown as Socket;
    const client = new Client({ id: name.toLowerCase(), socket });
    room.addClient(client);
    room.setUserIdentity(client.id, `${client.id}-key`, name);
    client.producerTransport = (await router.createDirectTransport()) as unknown as WebRtcTransport;
    registerMediaHandlers({
      socket,
      io,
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
    const publish = (kind: "audio" | "video", takeOverFrom?: string) =>
      new Promise<Answer>((resolve) => {
        nextSsrc += 1;
        void handlers.get("produce")?.(
          {
            kind,
            rtpParameters: {
              codecs: [kind === "video" ? VP8 : OPUS],
              encodings: [{ ssrc: nextSsrc }],
            },
            appData: { type: "screen", ...(takeOverFrom ? { takeOverFrom } : {}) },
          },
          resolve,
        );
      });
    return {
      client,
      shareScreen: (takeOverFrom?: string) => publish("video", takeOverFrom),
      shareSound: () => publish("audio"),
      told: () => payloadsOf("admin:mediaEnforced").map(({ replacedBy }) => replacedBy),
      sawClose: () => payloadsOf("producerClosed").map(({ producerId }) => producerId),
    };
  });
  const shares = () =>
    [...room.clients.values()].flatMap((client) =>
      client
        .getProducerInfos()
        .filter(({ type }) => type === "screen")
        .map(({ kind }) => `${client.id} ${kind}`),
    );
  return { room, people: await Promise.all(people), shares };
};

describe("taking over presenting", () => {
  it("stops the first share, sound included, and tells its presenter who presents now", async () => {
    const { room, people, shares } = await startCall("Priya", "Amara", "Ben");
    const [priya, amara, ben] = people;
    const first = await priya.shareScreen();
    await priya.shareSound();

    const second = await amara.shareScreen("priya");

    expect(second.error).toBeUndefined();
    expect(shares()).toEqual(["amara video"]);
    expect(room.screenShareProducerId).toBe(second.producerId);
    expect(priya.told()).toEqual([{ userId: "amara", displayName: "Amara" }]);
    expect(ben.sawClose()).toContain(first.producerId);
  });

  it("ends with exactly one share when two people take over at once", async () => {
    const { room, people, shares } = await startCall("Priya", "Amara", "Ben");
    const [priya, amara, ben] = people;
    await priya.shareScreen();

    const answers = await Promise.all([amara.shareScreen("priya"), ben.shareScreen("priya")]);

    const won = answers.filter(({ producerId }) => producerId);
    expect(won).toHaveLength(1);
    expect(shares()).toHaveLength(1);
    expect(room.screenShareProducerId).toBe(won[0]?.producerId);
    const winner = answers[0].producerId ? "Amara" : "Ben";
    expect(answers.filter(({ error }) => error)).toEqual([
      { error: "Screen is already being shared", presenter: { userId: winner.toLowerCase(), displayName: winner } },
    ]);
  });

  it("leaves the presenter alone when sharing is turned off for the one who takes over", async () => {
    const { room, people, shares } = await startCall("Priya", "Amara");
    const [priya, amara] = people;
    await priya.shareScreen();
    room.setParticipantScreenShareAllowed(false);

    expect(await amara.shareScreen("priya")).toMatchObject({ code: "TURNED_OFF_BY_HOST" });
    expect(shares()).toEqual(["priya video"]);
    expect(priya.told()).toEqual([]);
  });

  it("tells a presenter who comes back to a taken slot who presents now", async () => {
    const { room, people } = await startCall("Priya", "Amara");
    const [priya, amara] = people;
    const { producerId } = await amara.shareScreen();

    expect(await priya.shareScreen()).toEqual({
      error: "Screen is already being shared",
      presenter: { userId: "amara", displayName: "Amara" },
    });
    expect(room.screenShareProducerId).toBe(producerId);
  });
});
