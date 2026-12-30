import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import type { Router } from "mediasoup/types";
import { Server as SocketIOServer } from "socket.io";
import { io as connectSocket, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EARLY_CONNECTION_REFUSED } from "@conclave/meeting-core/early-connection";
import { Room } from "../config/classes/Room.js";
import { config } from "../config/config.js";
import { getRoomChannelId } from "../server/rooms.js";
import { LocalRoomRegistry } from "../server/roomRegistry.js";
import { attachSocketAuth } from "../server/socket/auth.js";
import { createSfuSocketServer } from "../server/socket/createSocketServer.js";
import { limitEarlySockets, type EarlySocketLimits } from "../server/socket/earlySockets.js";
import { createSfuState } from "../server/state.js";

const ROOM_ID = "early-room";
const HOST = "host@example.com";
const GUEST = "guest@example.com";

const servers: Array<{ io: SocketIOServer; http: HttpServer }> = [];
const sockets: ClientSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.disconnect();
  for (const { io, http } of servers.splice(0)) {
    await io.close();
    http.close();
  }
  vi.restoreAllMocks();
});

const listen = async (http: HttpServer, io: SocketIOServer): Promise<string> => {
  servers.push({ io, http });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
};

const startSfu = async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const state = createSfuState({
    roomRegistry: new LocalRoomRegistry({ instanceId: "sfu", instanceUrl: "http://localhost", ttlMs: 45_000 }),
  });
  const http = createServer();
  const url = await listen(http, createSfuSocketServer(http, { state }));
  const openRoom = () => {
    const router = { closed: false, rtpCapabilities: { codecs: [], headerExtensions: [] }, close: () => {} };
    const room = new Room({ id: ROOM_ID, clientId: "conclave", workerPid: null, router: router as unknown as Router });
    room.makePrimaryHost(HOST);
    room.allowUser(HOST);
    state.rooms.set(room.channelId, room);
    return room;
  };
  return { state, url, openRoom };
};

const startLimited = async (limits: Partial<EarlySocketLimits>) => {
  const plenty = { burst: 100, perSecond: 100 };
  const http = createServer();
  const io = new SocketIOServer(http);
  attachSocketAuth(io);
  limitEarlySockets(io, {
    onServer: 100, onNetwork: 100, perPerson: 100, networkOpens: plenty, personOpens: plenty, lifetimeMs: 60_000, ...limits,
  });
  io.on("connection", (socket) => socket.on("joinRoom", (_data: unknown, answer: () => void) => answer()));
  return listen(http, io);
};

const connect = async (url: string, email: string, options: { early: boolean; isHost?: boolean }) => {
  const token = jwt.sign(
    {
      userId: email, email, name: email, sessionId: `session-${email}`, clientId: "conclave", joinMode: "meeting",
      isHost: options.isHost === true,
    },
    config.sfuSecret,
    { algorithm: "HS256" },
  );
  const socket = connectSocket(url, {
    auth: { token, ...(options.early ? { early: true } : {}) },
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
  });
  sockets.push(socket);
  const heard: string[] = [];
  socket.onAny((event: string) => heard.push(event));
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  return { socket, heard };
};

type JoinAnswer = { status?: string; error?: string };
const join = (socket: ClientSocket, email: string) =>
  new Promise<JoinAnswer>((resolve) =>
    socket.emit("joinRoom", { roomId: ROOM_ID, sessionId: `session-${email}` }, resolve),
  );
const settled = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("a person who only got ready", () => {
  it("is nowhere in the room, and its host hears nothing of them", async () => {
    const { url, openRoom } = await startSfu();
    const room = openRoom();
    const host = await connect(url, HOST, { early: false, isHost: true });
    expect((await join(host.socket, HOST)).status).toBe("joined");
    await settled();
    const before = host.heard.length;

    const guest = await connect(url, GUEST, { early: true });
    await settled();
    expect(host.heard.slice(before)).toEqual([]);
    expect([...room.clients.keys()]).toHaveLength(1);
    expect(room.pendingClients.size).toBe(0);
    guest.socket.disconnect();
    await settled();

    expect(host.heard.slice(before)).toEqual([]);
    expect(guest.heard).toEqual([]);
  });

  it("opens no room and holds no place for one, even with a host's token", async () => {
    const { state, url } = await startSfu();
    await connect(url, HOST, { early: true, isHost: true });
    await settled();
    expect(state.rooms.size).toBe(0);
    expect(await state.roomRegistry.getAssignment(getRoomChannelId("conclave", ROOM_ID))).toBeNull();
  });

  it("still knocks at a locked room when they join", async () => {
    const { url, openRoom } = await startSfu();
    const room = openRoom();
    room.setLocked(true);
    const guest = await connect(url, GUEST, { early: true });
    expect((await join(guest.socket, GUEST)).status).toBe("waiting");
    expect(room.clients.size).toBe(0);
    expect(room.pendingClients.size).toBe(1);
  });

  it("still needs the meeting's code", async () => {
    const { url, openRoom } = await startSfu();
    openRoom().setMeetingInviteCode("a code");
    const guest = await connect(url, GUEST, { early: true });
    expect((await join(guest.socket, GUEST)).error).toMatch(/invite code/i);
  });

  it("is told a code with no room has none", async () => {
    const { url } = await startSfu();
    const guest = await connect(url, GUEST, { early: true });
    expect(await join(guest.socket, GUEST)).toMatchObject({ error: "No room found." });
  });
});

describe("how many can be ready on one server", () => {
  const open = (url: string, email: string, early = true) =>
    connect(url, email, { early }).then(
      () => "open",
      (error: Error) => error.message,
    );

  it.each([
    ["one person", { perPerson: 2 }, ["a@x.com", "a@x.com", "a@x.com"]],
    ["one network", { onNetwork: 2 }, ["a@x.com", "b@x.com", "c@x.com"]],
    ["the whole server", { onServer: 2 }, ["a@x.com", "b@x.com", "c@x.com"]],
    ["one person in a short time", { personOpens: { burst: 2, perSecond: 0 } }, ["a@x.com", "a@x.com", "a@x.com"]],
    ["one network in a short time", { networkOpens: { burst: 2, perSecond: 0 } }, ["a@x.com", "b@x.com", "c@x.com"]],
  ])("is capped for %s, while a real join still connects", async (_label, limits, people) => {
    const url = await startLimited(limits);
    const answers: string[] = [];
    for (const person of people) answers.push(await open(url, person));
    expect(answers).toEqual(["open", "open", EARLY_CONNECTION_REFUSED]);
    expect(await open(url, people[2], false)).toBe("open");
  });

  it("frees the place of one that joins or leaves", async () => {
    const url = await startLimited({ perPerson: 1 });
    const first = await connect(url, "a@x.com", { early: true });
    expect(await open(url, "a@x.com")).toBe(EARLY_CONNECTION_REFUSED);
    await join(first.socket, "a@x.com");
    const second = await connect(url, "a@x.com", { early: true });
    expect(await open(url, "a@x.com")).toBe(EARLY_CONNECTION_REFUSED);
    second.socket.disconnect();
    await settled();
    expect(await open(url, "a@x.com")).toBe("open");
  });

  it("closes one that is never used, and leaves one that joined open", async () => {
    const url = await startLimited({ lifetimeMs: 150 });
    const unused = await connect(url, "a@x.com", { early: true });
    const used = await connect(url, "b@x.com", { early: true });
    await join(used.socket, "b@x.com");
    await vi.waitFor(() => expect(unused.socket.connected).toBe(false));
    await settled();
    expect(used.socket.connected).toBe(true);
  });
});
