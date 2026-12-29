import { createHmac, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import type { Router, Worker } from "mediasoup/types";
import type { Server as SocketIOServer } from "socket.io";
import { io as connectSocket, type Socket } from "socket.io-client";
import { config } from "../../config/config.js";
import { registerAdminGateway, type AdminGateway } from "../../server/admin/adminGateway.js";
import { createAppsAuthorityRuntime } from "../../server/apps/authority/index.js";
import { createSfuApp } from "../../server/http/createApp.js";
import { createMemoryBackend } from "../../server/controlPlane/backends/memory.js";
import { controlPlaneStore, type ControlPlaneStore } from "../../server/controlPlane/store.js";
import { LocalRoomRegistry } from "../../server/roomRegistry.js";
import {
  createMemoryRoomRecoveryStore,
  type RoomRecoveryStore,
} from "../../server/roomRecoveryLedger.js";
import { createSfuSocketServer } from "../../server/socket/createSocketServer.js";
import { createSfuState, type SfuState } from "../../server/state.js";

export type Person = {
  name: string;
  email: string | null;
  received: Array<{ via: string; text: string }>;
};

type Access = { allowedUserKeys: string[]; blockedUserKeys: string[]; names: Record<string, string> };

export type Sent = {
  access: Access;
  allowed: string[];
  content: string;
  error?: string;
  hostUserId: string;
  hostUserIds: string[];
  id: string;
  isDirect?: boolean;
  kickedUserIds: string[];
  matches: unknown[];
  message: { id: string; userId: string };
  ok?: boolean;
  players: Array<{ id: string; name: string }>;
  producerId: string;
  queue: Array<{ userId: string }>;
  requiresInviteCode: boolean;
  roomEnded?: { roomId: string; message: string; endedBy: string };
  roomRecoveryPass: string;
  slug: string;
  state: Record<string, unknown>;
  status: string;
  stayId: string;
  success?: boolean;
  token: string;
  userId: string;
  users: Array<{ userId: string; stayId: string }>;
  displayName: string;
};

export type Seat = {
  person: Person;
  socket: Socket;
  events: Array<{ event: string; payload: Sent }>;
  ask: (event: string, ...payload: unknown[]) => Promise<Sent>;
  tell: (event: string, ...payload: unknown[]) => Promise<Sent>;
  join: () => Promise<Sent>;
  leave: () => void;
  heard: (event: string, test?: (payload: Sent) => boolean, from?: number) => Promise<Sent>;
};

export type Durable = { recovery: RoomRecoveryStore; schedule: ControlPlaneStore };

export type Sfu = {
  state: SfuState;
  url: string;
  io: SocketIOServer;
  http: HttpServer;
  operators: AdminGateway;
};

export const durable = (): Durable => ({
  recovery: createMemoryRoomRecoveryStore(),
  schedule: controlPlaneStore(createMemoryBackend()),
});

export const person = (name: string, email: string | null = null): Person => ({ name, email, received: [] });

const base64Words = /[\w+/-]{12,}={0,2}/g;

export const reads = (text: string, secret: string, depth = 0): boolean => {
  if (text.toLowerCase().includes(secret)) return true;
  if (depth === 6) return false;
  const decoded = text
    .replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9A-Fa-f]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (decoded !== text && reads(decoded, secret, depth + 1)) return true;
  return [...text.matchAll(base64Words)].some(([word]) =>
    reads(Buffer.from(word, "base64url").toString("latin1"), secret, depth + 1));
};

export const leaks = (people: readonly Person[]): string[] => {
  const found = new Set<string>();
  for (const reader of people) {
    for (const other of people) {
      if (other === reader || !other.email) continue;
      const handle = other.email.split("@")[0];
      for (const { via, text } of reader.received) {
        if (reads(text, other.email)) found.add(`${reader.name} received the email of ${other.name} via ${via}`);
        else if (reads(text, handle)) found.add(`${reader.name} received the mailbox name of ${other.name} via ${via}`);
      }
    }
  }
  return [...found];
};

const standInProducer = (options: { kind: string; rtpParameters: unknown; appData: object; paused?: boolean }) => {
  const events = new EventEmitter();
  const observer = new EventEmitter();
  const producer = {
    id: randomUUID(),
    kind: options.kind,
    rtpParameters: options.rtpParameters,
    appData: options.appData,
    paused: options.paused ?? false,
    closed: false,
    score: [],
    observer,
    on: (event: string, listener: () => void) => events.on(event, listener),
    getStats: async () => [],
    pause: async () => {
      producer.paused = true;
      observer.emit("pause");
    },
    resume: async () => {
      producer.paused = false;
      observer.emit("resume");
    },
    close: () => {
      if (producer.closed) return;
      producer.closed = true;
      observer.emit("close");
    },
  };
  return producer;
};

const standInTransport = () => {
  const events = new EventEmitter();
  return {
    id: randomUUID(),
    closed: false,
    observer: new EventEmitter(),
    iceParameters: {},
    iceCandidates: [],
    dtlsParameters: {},
    on: (event: string, listener: () => void) => events.on(event, listener),
    getStats: async () => [],
    setMaxIncomingBitrate: async () => {},
    produce: async (options: Parameters<typeof standInProducer>[0]) => standInProducer(options),
    close: () => {},
  };
};

const standInWorker = (): Worker => {
  const createRouter = async () => {
    const router = {
      closed: false,
      rtpCapabilities: { codecs: [], headerExtensions: [] },
      canConsume: () => false,
      createWebRtcTransport: async () => standInTransport(),
      createActiveSpeakerObserver: async () => ({ on: () => {}, addProducer: async () => {}, close: () => {} }),
      createAudioLevelObserver: async () => ({ on: () => {}, addProducer: async () => {}, close: () => {} }),
      close: () => {
        router.closed = true;
      },
    };
    return router as unknown as Router;
  };
  return { pid: 1, closed: false, createRouter } as unknown as Worker;
};

const running: Sfu[] = [];
const seats: Socket[] = [];

export const startSfu = async (stores: Durable = durable()): Promise<Sfu> => {
  const state = createSfuState({
    roomRegistry: new LocalRoomRegistry({ instanceId: randomUUID(), instanceUrl: "http://localhost", ttlMs: 45_000 }),
    roomRecoveryStore: stores.recovery,
    controlPlane: stores.schedule,
    appsAuthority: createAppsAuthorityRuntime(),
  });
  state.workers = [standInWorker()];
  let io: SocketIOServer | null = null;
  const http = createServer(createSfuApp({ state, config, getIo: () => io }));
  io = createSfuSocketServer(http, { state });
  const operators = registerAdminGateway({ io, state, secret: config.sfuSecret, instanceId: "recorded", version: "test" });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const sfu = { state, io, http, operators, url: `http://127.0.0.1:${(http.address() as AddressInfo).port}` };
  running.push(sfu);
  return sfu;
};

const stopSfu = async (sfu: Sfu): Promise<void> => {
  sfu.operators.dispose();
  await sfu.io.close();
  sfu.http.close();
};

export const closeRecordedCalls = async (): Promise<void> => {
  for (const socket of seats.splice(0)) socket.disconnect();
  for (const sfu of running.splice(0)) await stopSfu(sfu);
};

const connect = async (url: string, auth: object, who: Person, from?: string): Promise<Omit<Seat, "join">> => {
  const socket = connectSocket(url, {
    auth,
    ...(from ? { extraHeaders: { "x-forwarded-for": from } } : {}),
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
    autoConnect: false,
  });
  seats.push(socket);
  const events: Seat["events"] = [];
  socket.onAny((event: string, payload: Sent) => events.push({ event, payload }));
  let lastEvent = "handshake";
  socket.io.on("open", () => {
    socket.io.engine.on("packet", (packet: { data?: unknown }) => {
      const { data } = packet;
      if (data === undefined) return;
      const text = typeof data === "string" ? data : Buffer.from(data as ArrayBuffer).toString("latin1");
      if (typeof data === "string") lastEvent = /^[25][^[]*\["([^"]+)"/.exec(data)?.[1] ?? "an answer";
      who.received.push({ via: lastEvent, text });
    });
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    socket.connect();
  });
  const tell = async (event: string, ...payload: unknown[]): Promise<Sent> => {
    try {
      return (await socket.timeout(3_000).emitWithAck(event, ...payload)) as Sent;
    } catch {
      throw new Error(`${event} was never answered`);
    }
  };
  const ask = async (event: string, ...payload: unknown[]) => {
    const answer = await tell(event, ...payload);
    if (answer.error || answer.success === false || answer.ok === false) {
      throw new Error(`${event}: ${JSON.stringify(answer)}`);
    }
    return answer;
  };
  const heard = async (event: string, test: (payload: Sent) => boolean = () => true, from = 0) => {
    const started = Date.now();
    for (;;) {
      const found = events.slice(from).filter((entry) => entry.event === event && test(entry.payload)).at(-1);
      if (found) return found.payload;
      if (Date.now() - started > 4_000) throw new Error(`${who.name} never received ${event}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  return { person: who, socket, events, ask, tell, heard, leave: () => socket.disconnect() };
};

export const sit = async (
  sfu: Sfu,
  who: Person,
  options: {
    roomId: string;
    sessionId: string;
    opens?: boolean;
    watches?: boolean;
    claims?: Record<string, unknown>;
    from?: string;
  },
): Promise<Seat> => {
  const token = jwt.sign(
    {
      userId: who.email ?? `guest-${options.sessionId}`,
      ...(who.email ? { email: who.email } : {}),
      name: who.name,
      sessionId: options.sessionId,
      clientId: "conclave",
      joinMode: options.watches ? "webinar_attendee" : "meeting",
      ...(options.opens ? { isHost: true, allowRoomCreation: true } : {}),
      ...options.claims,
    },
    config.sfuSecret,
    { algorithm: "HS256" },
  );
  const seat = await connect(sfu.url, { token }, who, options.from);
  return { ...seat, join: () => seat.ask("joinRoom", { roomId: options.roomId, sessionId: options.sessionId }) };
};

export const operate = (sfu: Sfu, who: Person): Promise<Omit<Seat, "join">> => {
  const payload = Buffer.from(JSON.stringify({ sub: who.email, exp: Date.now() + 60_000 })).toString("base64url");
  const signature = createHmac("sha256", config.sfuSecret).update(payload).digest("base64url");
  return connect(`${sfu.url}/admin`, { token: `${payload}.${signature}` }, who);
};

export const letIn = async (host: Seat, seat: Seat, how: (userId: string) => Promise<unknown>) => {
  const before = host.events.length;
  if ((await seat.join()).status !== "waiting") throw new Error(`${seat.person.name} did not have to knock`);
  const knock = await host.heard("userRequestedJoin", undefined, before);
  await how(knock.userId);
  await seat.heard("joinApproved");
  const joined = await seat.join();
  if (joined.status !== "joined") throw new Error(`${seat.person.name} was not let in: ${JSON.stringify(joined)}`);
  return joined;
};
