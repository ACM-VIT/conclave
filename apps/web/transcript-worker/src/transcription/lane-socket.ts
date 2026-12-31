import { TRANSCRIPTION_CONNECT_TIMEOUT_MS } from "../constants";
import { AudioNotSent } from "./types";

type LaneEvent = "message" | "close" | "error";
type LaneListener = (event: { data?: unknown }) => void;

export type OpenProviderSocket = (signal: AbortSignal) => Promise<WebSocket>;

export class LaneSocket {
  private socket: WebSocket | null = null;
  private readonly listeners: [LaneEvent, LaneListener][] = [];
  private readonly opening = new AbortController();
  private closed = false;
  private broken = false;

  constructor(
    opened: WebSocket | OpenProviderSocket,
    onOpen: () => void,
    onOpenFailed: (error: unknown) => void,
  ) {
    if (typeof opened !== "function") {
      this.socket = opened;
      return;
    }
    const timeout = setTimeout(
      () => this.opening.abort(new Error("Transcript provider connection timed out.")),
      TRANSCRIPTION_CONNECT_TIMEOUT_MS,
    );
    opened(this.opening.signal).then(
      (socket) => {
        clearTimeout(timeout);
        if (this.closed) {
          try {
            socket.close();
          } catch {}
          return;
        }
        this.socket = socket;
        for (const [type, listener] of this.listeners) socket.addEventListener(type, listener as EventListener);
        onOpen();
      },
      (error: unknown) => {
        clearTimeout(timeout);
        if (!this.closed) onOpenFailed(error);
      },
    );
  }

  get open(): boolean {
    return this.socket !== null && !this.closed && !this.broken;
  }

  send(raw: string): void {
    if (!this.socket || !this.open) throw new AudioNotSent();
    try {
      this.socket.send(raw);
    } catch {
      this.broken = true;
      queueMicrotask(() => {
        if (this.closed) return;
        for (const [type, listener] of this.listeners) if (type === "error") listener({});
      });
      throw new AudioNotSent();
    }
  }

  close(): void {
    this.closed = true;
    if (!this.socket) this.opening.abort();
    try {
      this.socket?.close();
    } catch {}
  }

  addEventListener(type: LaneEvent, listener: LaneListener): void {
    this.listeners.push([type, listener]);
    this.socket?.addEventListener(type, listener as EventListener);
  }
}
