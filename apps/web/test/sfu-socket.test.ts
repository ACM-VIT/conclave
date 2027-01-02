import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionCancelled,
  DIRECT_HEAD_START_MS,
  DIRECT_LAST_CHANCE_MS,
  openSfuSocket,
  ASK_AGAIN_MS,
  openSfuSocketAfterOutage,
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
    this.isOpening = false;
    this.handlers.get("connect")?.();
  }
  fail(error: Error) {
    this.handlers.get("connect_error")?.(error);
  }
  isOpening = true;
  io = { engine: { transport: { close: () => (this.isOpening = false) } } };
  disconnect() {
    this.isClosed = true;
    if (this.connected) this.isOpening = false;
    this.connected = false;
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

it("really hangs up a dial that never opened, which socket.io leaves open and Chrome makes the next one wait for", async () => {
  const outcome = open("");
  leave.abort();
  await pass(0);
  expect(outcome.value).toBeInstanceOf(ConnectionCancelled);
  expect(sockets[0].isOpening).toBe(false);
});

describe("dialling again after an outage", () => {
  type Question = { url: string; signal: AbortSignal; answer: () => void; fail: () => void };
  let questions: Question[];
  const dialAgain = () => {
    questions = [];
    vi.stubGlobal("fetch", (url: URL, { signal }: { signal: AbortSignal }) =>
      new Promise<void>((resolve, reject) => {
        questions.push({ url: String(url), signal, answer: resolve, fail: () => reject(new TypeError("Failed to fetch")) });
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    );
    const outcome = { value: undefined as unknown };
    openSfuSocketAfterOutage({ io, url: USUAL, token: "token", signal: leave.signal }).then(
      (socket) => (outcome.value = socket),
      (error: unknown) => (outcome.value = error),
    );
    return outcome;
  };

  it("asks the same address every two seconds beside one dial, and dials anew once it answers", async () => {
    const outcome = dialAgain();
    await pass(ASK_AGAIN_MS * 3);
    expect(questions.map(({ url }) => url)).toEqual(Array(4).fill(`${USUAL}/health`));
    expect(questions.map(({ signal }) => signal.aborted)).toEqual([true, true, true, false]);
    expect(sockets).toHaveLength(1);

    questions[3].answer();
    await pass(0);
    expect(sockets[0].isOpening).toBe(false);
    expect(sockets).toHaveLength(2);
    sockets[1].connect();
    await pass(ASK_AGAIN_MS * 3);
    expect(outcome.value).toBe(sockets[1]);
    expect(questions).toHaveLength(4);
  });

  it("leaves a dial alone that is only slow, because the address answered when it began", async () => {
    const outcome = dialAgain();
    questions[0].answer();
    await pass(ASK_AGAIN_MS * 4);
    expect(questions).toHaveLength(1);
    expect(sockets).toHaveLength(1);
    sockets[0].connect();
    await pass(0);
    expect(outcome.value).toBe(sockets[0]);
    expect(sockets[0].connected).toBe(true);
  });

  it("counts a question that could not be asked as no answer", async () => {
    dialAgain();
    questions[0].fail();
    await pass(ASK_AGAIN_MS);
    questions[1].answer();
    await pass(0);
    expect(sockets).toHaveLength(2);
  });

  it("asks nothing for somebody who left before the dial began", async () => {
    leave.abort();
    const outcome = dialAgain();
    await pass(ASK_AGAIN_MS * 2);
    expect(outcome.value).toBeInstanceOf(ConnectionCancelled);
    expect(questions).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops asking when the dial opens, is refused, or the person leaves", async () => {
    const opened = dialAgain();
    sockets[0].connect();
    await pass(ASK_AGAIN_MS * 2);
    expect(opened.value).toBe(sockets[0]);
    expect(sockets[0].connected).toBe(true);
    expect(questions).toHaveLength(1);

    const refused = dialAgain();
    sockets[1].fail(refusal("Invalid token"));
    await pass(ASK_AGAIN_MS * 2);
    expect(refused.value).toMatchObject({ message: "Invalid token" });
    expect(questions).toHaveLength(1);

    const left = dialAgain();
    leave.abort();
    await pass(ASK_AGAIN_MS * 2);
    expect(left.value).toBeInstanceOf(ConnectionCancelled);
    expect(sockets[2].isOpening).toBe(false);
    expect(questions).toHaveLength(1);
  });
});
