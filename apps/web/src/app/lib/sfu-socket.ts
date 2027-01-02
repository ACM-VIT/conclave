import type { Socket } from "socket.io-client";
import { SOCKET_CONNECT_TIMEOUT_MS, SOCKET_TIMEOUT_MS } from "./constants";
import { MeetFailure } from "./utils";

export const DIRECT_HEAD_START_MS = 250;
export const DIRECT_LAST_CHANCE_MS = 2_000;
export const ASK_AGAIN_MS = 2_000;
const ROUTE_STORAGE_KEY = "conclave:sfu-route";

type SocketIo = typeof import("socket.io-client").io;
type Transports = ("websocket" | "polling")[];

export type SfuSocketRequest = {
  io: SocketIo;
  url: string;
  directUrl?: string;
  token: string;
  early?: boolean;
  signal: AbortSignal;
};

export class ConnectionCancelled extends Error {
  constructor() {
    super("Meeting connection was cancelled");
  }
}

export class DialAgain extends ConnectionCancelled {}

export const closeLine = (socket: Socket): void => {
  socket.io.engine.transport.close();
};

const hangUp = (socket: Socket): void => {
  socket.disconnect();
  closeLine(socket);
};

const openRoute = (
  { io, token, early = false }: SfuSocketRequest,
  url: string,
  transports: Transports,
  signal: AbortSignal,
): Promise<Socket> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ConnectionCancelled());
      return;
    }
    const socket = io(url, {
      transports,
      tryAllTransports: true,
      timeout: SOCKET_TIMEOUT_MS,
      reconnection: false,
      auth: { token, ...(early ? { early: true } : {}) },
    });
    const settle = (finish: () => void) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      finish();
    };
    const giveUp = (error: Error) =>
      settle(() => {
        hangUp(socket);
        reject(error);
      });
    const cancel = () => giveUp(new ConnectionCancelled());
    const timeout = setTimeout(
      () => giveUp(new MeetFailure("Connection timeout", "timeout")),
      SOCKET_CONNECT_TIMEOUT_MS,
    );
    signal.addEventListener("abort", cancel, { once: true });
    socket.on("connect", () => settle(() => resolve(socket)));
    socket.on("connect_error", giveUp);
  });

const openUsualRoute = (request: SfuSocketRequest, signal: AbortSignal) =>
  openRoute(request, request.url, ["websocket", "polling"], signal);

const readRoute = (): string | null => {
  try {
    return window.sessionStorage.getItem(ROUTE_STORAGE_KEY);
  } catch {
    return null;
  }
};

const rememberRoute = (route: "direct" | "usual"): void => {
  try {
    window.sessionStorage.setItem(ROUTE_STORAGE_KEY, route);
  } catch {
    return;
  }
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const ignore = () => {};
const wasRefusedByServer = (error: unknown) => error instanceof Error && "data" in error;

const raceRoutes = async (request: SfuSocketRequest, directUrl: string): Promise<Socket> => {
  const directAttempt = new AbortController();
  const usualAttempt = new AbortController();
  const stop = () => {
    directAttempt.abort();
    usualAttempt.abort();
  };
  if (request.signal.aborted) stop();
  request.signal.addEventListener("abort", stop, { once: true });

  const direct = openRoute(request, directUrl, ["websocket"], directAttempt.signal);
  const directFailed = new Promise<void>((resolve) => void direct.catch(() => resolve()));
  const usual = Promise.race([directFailed, pause(DIRECT_HEAD_START_MS)]).then(() =>
    openUsualRoute(request, usualAttempt.signal),
  );
  usual.catch(async (error: unknown) => {
    if (!wasRefusedByServer(error)) await pause(DIRECT_LAST_CHANCE_MS);
    directAttempt.abort();
  });

  let winner: Socket | null = null;
  try {
    const first = await Promise.any([
      direct.then((socket) => ({ socket, route: "direct" as const })),
      usual.then((socket) => ({ socket, route: "usual" as const })),
    ]);
    winner = first.socket;
    rememberRoute(first.route);
    return winner;
  } catch {
    return await usual;
  } finally {
    request.signal.removeEventListener("abort", stop);
    stop();
    for (const attempt of [direct, usual]) {
      attempt.then((socket) => (socket === winner ? undefined : socket.disconnect())).catch(ignore);
    }
  }
};

export const openSfuSocket = (request: SfuSocketRequest): Promise<Socket> =>
  request.directUrl && readRoute() !== "usual"
    ? raceRoutes(request, request.directUrl)
    : openUsualRoute(request, request.signal);

const linkedTo = (signal: AbortSignal): AbortController => {
  const link = new AbortController();
  if (signal.aborted) link.abort();
  signal.addEventListener("abort", () => link.abort(), { once: true, signal: link.signal });
  return link;
};

const untilItAnswersAgain = (url: string, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return;
    let question = linkedTo(signal);
    const ask = (next: () => void) =>
      void fetch(new URL("/health", url), {
        mode: "no-cors",
        cache: "no-store",
        signal: question.signal,
      }).then(next, ignore);
    const askAgain = setInterval(() => {
      question.abort();
      question = linkedTo(signal);
      ask(resolve);
    }, ASK_AGAIN_MS);
    const stop = () => clearInterval(askAgain);
    signal.addEventListener("abort", stop, { once: true });
    ask(stop);
  });

export const openSfuSocketAfterOutage = async (request: SfuSocketRequest): Promise<Socket> => {
  const fromBefore = linkedTo(request.signal);
  const dial = openSfuSocket({ ...request, signal: fromBefore.signal });
  const answersAgain = untilItAnswersAgain(request.url, fromBefore.signal).then(() => null);
  let socket: Socket | null = null;
  try {
    socket = await Promise.race([dial, answersAgain]);
  } finally {
    fromBefore.abort();
    dial.then((late) => (late === socket ? undefined : late.disconnect())).catch(ignore);
  }
  return socket ?? openSfuSocket(request);
};
