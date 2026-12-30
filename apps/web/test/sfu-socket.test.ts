import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionCancelled,
  DIRECT_HEAD_START_MS,
  DIRECT_LAST_CHANCE_MS,
  openSfuSocket,
  type SfuSocketRequest,
} from "../src/app/lib/sfu-socket";

const DIRECT = "https://sfu-a-direct.example";
const USUAL = "https://sfu-a.example";

class FakeSocket {
  connected = false;
  isClosed = false;
  private handlers = new Map<string, (value?: unknown) => void>();
  constructor(
    readonly url: string,
    readonly options: { transports: string[]; auth: unknown },
  ) {}
  on(event: string, handler: (value?: unknown) => void) {
    this.handlers.set(event, handler);
  }
  connect() {
    this.connected = true;
    this.handlers.get("connect")?.();
  }
  fail(error: Error) {
    this.handlers.get("connect_error")?.(error);
  }
  disconnect() {
    this.connected = false;
    this.isClosed = true;
  }
}

let sockets: FakeSocket[];
let leave: AbortController;
let storage: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  storage = new Map();
  leave = new AbortController();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const io = ((url: string, options: FakeSocket["options"]) => {
  const socket = new FakeSocket(url, options);
  sockets.push(socket);
  return socket;
}) as unknown as SfuSocketRequest["io"];

const open = (directUrl: string | undefined = DIRECT) => {
  const opening = openSfuSocket({ io, url: USUAL, directUrl, token: "token", signal: leave.signal });
  const outcome = { value: undefined as unknown };
  opening.then(
    (socket) => (outcome.value = socket),
    (error: unknown) => (outcome.value = error),
  );
  return outcome;
};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const opened = () => sockets.map(({ url }) => url);
const socketTo = (url: string) => sockets.findLast((socket) => socket.url === url)!;
const networkFailure = () => Object.assign(new Error("websocket error"), { type: "TransportError" });
const refusal = (message: string) => Object.assign(new Error(message), { data: undefined });

describe("a server with one address", () => {
  it("is connected to right away, by either transport", async () => {
    const outcome = open("");
    expect(opened()).toEqual([USUAL]);
    expect(sockets[0].options).toMatchObject({ transports: ["websocket", "polling"], auth: { token: "token" } });
    sockets[0].connect();
    await pass(0);
    expect(outcome.value).toBe(sockets[0]);
  });
});

describe("a server with a direct address too", () => {
  it("is reached directly, and the usual way is not touched when that is quick", async () => {
    const outcome = open();
    expect(opened()).toEqual([DIRECT]);
    await pass(DIRECT_HEAD_START_MS - 1);
    socketTo(DIRECT).connect();
    await pass(60_000);
    expect(outcome.value).toBe(socketTo(DIRECT));
    expect(opened()).toEqual([DIRECT]);
    expect(socketTo(DIRECT).connected).toBe(true);
  });

  it("costs only the head start on a network that blocks the direct address, once per tab", async () => {
    const outcome = open();
    await pass(DIRECT_HEAD_START_MS);
    expect(opened()).toEqual([DIRECT, USUAL]);
    socketTo(USUAL).connect();
    await pass(0);
    expect(outcome.value).toBe(socketTo(USUAL));
    expect(socketTo(DIRECT).isClosed).toBe(true);

    sockets = [];
    open();
    expect(opened()).toEqual([USUAL]);
  });

  it("goes the usual way at once when the direct address refuses the connection", async () => {
    open();
    await pass(20);
    socketTo(DIRECT).fail(networkFailure());
    await pass(0);
    expect(opened()).toEqual([DIRECT, USUAL]);
  });

  it("keeps the direct connection when it is ready first, closes the other and starts there next time", async () => {
    const outcome = open();
    await pass(DIRECT_HEAD_START_MS);
    socketTo(DIRECT).connect();
    socketTo(USUAL).connect();
    await pass(0);
    expect(outcome.value).toBe(socketTo(DIRECT));
    expect(socketTo(DIRECT).connected).toBe(true);
    expect(socketTo(USUAL).isClosed).toBe(true);

    sockets = [];
    open();
    expect(opened()).toEqual([DIRECT]);
  });

  it("passes on what the server says without waiting for the direct address", async () => {
    const outcome = open();
    await pass(DIRECT_HEAD_START_MS);
    socketTo(USUAL).fail(refusal("Invalid token"));
    await pass(0);
    expect(outcome.value).toMatchObject({ message: "Invalid token" });
    expect(socketTo(DIRECT).isClosed).toBe(true);
  });

  it("gives the direct address a last chance when the usual way is cut off", async () => {
    const outcome = open();
    await pass(DIRECT_HEAD_START_MS);
    socketTo(USUAL).fail(networkFailure());
    await pass(DIRECT_LAST_CHANCE_MS - 1);
    expect(outcome.value).toBeUndefined();
    socketTo(DIRECT).connect();
    await pass(0);
    expect(outcome.value).toBe(socketTo(DIRECT));
  });

  it("gives up soon after both fail to answer", async () => {
    const outcome = open();
    await pass(DIRECT_HEAD_START_MS);
    socketTo(USUAL).fail(networkFailure());
    await pass(DIRECT_LAST_CHANCE_MS);
    expect(outcome.value).toMatchObject({ message: "websocket error" });
    expect(socketTo(DIRECT).isClosed).toBe(true);
  });

  it.each([0, DIRECT_HEAD_START_MS])("closes every connection when the person leaves after %i ms", async (ms) => {
    const outcome = open();
    await pass(ms);
    leave.abort();
    await pass(DIRECT_HEAD_START_MS);
    expect(outcome.value).toBeInstanceOf(ConnectionCancelled);
    expect(sockets.every(({ isClosed }) => isClosed)).toBe(true);
    expect(sockets.length).toBe(ms === 0 ? 1 : 2);
  });

  it("works in a browser that keeps no session storage", async () => {
    vi.stubGlobal("window", {
      get sessionStorage(): never {
        throw new Error("SecurityError");
      },
    });
    const outcome = open();
    socketTo(DIRECT).connect();
    await pass(0);
    expect(outcome.value).toBe(socketTo(DIRECT));
  });
});
