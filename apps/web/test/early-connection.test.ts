import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEarlyConnections,
  type EarlyConnections,
  type IntendedJoin,
} from "../src/app/lib/early-connection";
import { holdJoinInfo, planJoinInfo } from "../src/app/lib/held-join-info";
import type { JoinInfoAnswer } from "../src/app/lib/join-info-request";
import { openSfuSocket } from "../src/app/lib/sfu-socket";

const HOUR_MS = 60 * 60_000;
const ADA = { id: "ada", email: "ada@example.com", name: "Ada" };
const CLICK: IntendedJoin = { roomId: "kite-moss-pale", isHost: false, joinMode: "meeting", user: ADA };

const tokenExpiringIn = (ms: number): string => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({ userId: "ada", exp: Math.floor((Date.now() + ms) / 1000) }),
    "signature",
  ].join(".");
};

class FakeSocket {
  connected = false;
  io = { engine: { transport: { close() {} } } };
  handlers = new Map<string, Array<(value?: unknown) => void>>();
  on(event: string, handler: (value?: unknown) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }
  receive(event: string, value?: unknown) {
    this.connected = event === "connect";
    this.handlers.get(event)?.forEach((handler) => handler(value));
  }
  disconnect() {
    this.connected = false;
  }
}

type Opened = { url: string; auth: unknown; socket: FakeSocket };
let opened: Opened[];
let requests: { join: IntendedJoin; signal: AbortSignal }[];
let answer: () => Promise<JoinInfoAnswer>;
let connects: (socket: FakeSocket) => void;
let early: EarlyConnections;

beforeEach(() => {
  vi.useFakeTimers();
  opened = [];
  requests = [];
  answer = async () => ({ token: "token", sfuUrl: "https://sfu.example" });
  connects = (socket) => socket.receive("connect");
  const io = ((url: string, { auth }: { auth: unknown }) => {
    const socket = new FakeSocket();
    opened.push({ url, auth, socket });
    queueMicrotask(() => connects(socket));
    return socket;
  }) as unknown as Parameters<typeof openSfuSocket>[0]["io"];
  early = createEarlyConnections({
    askToJoin: (join, signal) => {
      requests.push({ join, signal });
      return answer();
    },
    openSocket: ({ sfuUrl, token }, signal) =>
      openSfuSocket({ io, url: sfuUrl, token, early: true, signal }),
  });
});

afterEach(() => {
  early.drop();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
const getReady = async (join: IntendedJoin = CLICK) => {
  early.getReady(join);
  await settle();
};
const openSockets = () => opened.filter(({ socket }) => socket.connected).length;

describe("a connection opened before the click", () => {
  it("is handed to the click, marked early for the server", async () => {
    await getReady();
    const found = await early.find(CLICK);
    expect(found?.joinInfo.token).toBe("token");
    expect(found?.takeSocket()).toBe(opened[0].socket);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ url: "https://sfu.example", auth: { token: "token", early: true } });
    await vi.advanceTimersByTimeAsync(HOUR_MS);
    expect(opened[0].socket.connected).toBe(true);
  });

  it("is waited for by a click that comes before it is open", async () => {
    connects = () => {};
    await getReady();
    const finding = early.find(CLICK);
    opened[0].socket.receive("connect");
    expect((await finding)?.takeSocket()).toBe(opened[0].socket);
    expect(requests).toHaveLength(1);
  });

  it("is waited for at most four seconds, and then the click asks the normal way", async () => {
    connects = () => {};
    await getReady();
    let found: unknown = "waiting";
    void early.find(CLICK).then((answered) => (found = answered));
    await vi.advanceTimersByTimeAsync(3_900);
    expect(found).toBe("waiting");
    await vi.advanceTimersByTimeAsync(200);
    expect(found).toBeNull();
    expect(requests[0].signal.aborted).toBe(true);
  });

  it("is asked for once however often the person points at the button", async () => {
    await getReady();
    await getReady();
    expect(requests).toHaveLength(1);
  });

  it("closes after a minute without a click", async () => {
    await getReady();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(openSockets()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(openSockets()).toBe(0);
    expect(await early.find(CLICK)).toBeNull();
  });

  it("is not used after a minute even when the page's timers were asleep", async () => {
    await getReady();
    vi.setSystemTime(Date.now() + 61_000);
    expect(await early.find(CLICK)).toBeNull();
    expect(openSockets()).toBe(0);
  });

  const CHANGES: [string, Partial<IntendedJoin>][] = [
    ["name", { user: { ...ADA, name: "Ada L" } }],
    ["account", { user: { ...ADA, id: "grace" } }],
    ["account, to a guest of the same name", { user: { name: "Ada" } }],
    ["room", { roomId: "other-room" }],
    ["role", { isHost: true }],
    ["way of joining", { joinMode: "webinar_attendee" }],
  ];

  it.each(CHANGES)("is thrown away when the click has another %s", async (_what, change) => {
    await getReady();
    expect(await early.find({ ...CLICK, ...change })).toBeNull();
    expect(openSockets()).toBe(0);
  });

  it.each(CHANGES)("is thrown away as soon as the page changes the %s", async (_what, change) => {
    await getReady();
    early.keepOnly([{ ...CLICK, ...change }]);
    expect(openSockets()).toBe(0);
    expect(await early.find(CLICK)).toBeNull();
  });

  it("is one at a time: getting ready for another room closes the last one", async () => {
    await getReady();
    await getReady({ ...CLICK, roomId: "other-room" });
    expect(opened).toHaveLength(2);
    expect(openSockets()).toBe(1);
    expect(opened[0].socket.connected).toBe(false);
  });

  it("stops the request it is still waiting for when it is thrown away", async () => {
    answer = () => new Promise(() => {});
    await getReady();
    early.drop();
    expect(requests[0].signal.aborted).toBe(true);
  });

  it("gives up the connection it is still opening when it is thrown away", async () => {
    connects = () => {};
    await getReady();
    const disconnect = vi.spyOn(opened[0].socket, "disconnect");
    early.drop();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("is opened a few times in a row by one page, then only now and then", async () => {
    for (let room = 0; room < 40; room += 1) await getReady({ ...CLICK, roomId: `room-${room}` });
    expect(requests).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(10_000);
    await getReady({ ...CLICK, roomId: "later" });
    await getReady({ ...CLICK, roomId: "latest" });
    expect(requests).toHaveLength(7);
  });

  it("leaves the answer for the click when the server takes no early connections", async () => {
    connects = (socket) => socket.receive("connect_error", new Error("No early connections right now"));
    await getReady();
    const found = await early.find(CLICK);
    expect(found?.joinInfo.token).toBe("token");
    expect(found?.takeSocket()).toBeNull();
  });

  it.each([
    ["the join route fails", () => (answer = () => Promise.reject(new Error("503")))],
    ["the server cannot be reached", () => (connects = (socket) => socket.receive("connect_error", new Error("xhr")))],
  ])("leaves nothing for the click when %s", async (_what, breakIt) => {
    breakIt();
    await getReady();
    expect(await early.find(CLICK)).toBeNull();
  });

  it("leaves nothing for the click when the server closed it", async () => {
    await getReady();
    opened[0].socket.receive("disconnect", "transport close");
    expect(await early.find(CLICK)).toBeNull();
  });

  it("keeps the answer's TURN lifetime from when it was given, so a later call does not reuse it too long", async () => {
    answer = async () => ({
      token: tokenExpiringIn(12 * HOUR_MS),
      sfuUrl: "https://sfu.example",
      iceServers: [{ urls: "turn:turn.example", username: "u", credential: "c" }],
      iceServersTtlSeconds: 60 * 60,
    });
    const askedAt = Date.now();
    await getReady();
    await vi.advanceTimersByTimeAsync(50_000);
    const { joinInfo, receivedAt } = (await early.find(CLICK))!;
    const grant = { joinMode: "meeting", userId: "ada", isHost: false };
    const held = holdJoinInfo(joinInfo, { roomId: CLICK.roomId, grant, receivedAt });
    const plan = (now: number) =>
      planJoinInfo({ held, roomId: CLICK.roomId, grant, now, isFirstReconnectAttempt: true });
    expect(held.relayExpiresAt).toBe(askedAt + HOUR_MS);
    expect(plan(askedAt + 10 * 60_000).source).toBe("held");
    expect(plan(askedAt + 2 * HOUR_MS).source).toBe("fresh");
  });
});
