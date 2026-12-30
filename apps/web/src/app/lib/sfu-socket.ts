import type { Socket } from "socket.io-client";
import { SOCKET_CONNECT_TIMEOUT_MS, SOCKET_TIMEOUT_MS } from "./constants";
import { MeetFailure } from "./utils";

type SocketIo = typeof import("socket.io-client").io;

export type SfuSocketRequest = {
  io: SocketIo;
  url: string;
  token: string;
  early?: boolean;
  signal: AbortSignal;
};

export class ConnectionCancelled extends Error {
  constructor() {
    super("Meeting connection was cancelled");
  }
}

export const openSfuSocket = ({ io, url, token, early = false, signal }: SfuSocketRequest): Promise<Socket> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ConnectionCancelled());
      return;
    }
    const socket = io(url, {
      transports: ["websocket", "polling"],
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
        socket.disconnect();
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
