import type { Socket } from "socket.io-client";
import {
  EARLY_CONNECTION_LIFETIME_MS,
  EARLY_CONNECTION_REFUSED,
} from "@conclave/meeting-core/early-connection";
import type { JoinInfoAnswer } from "./join-info-request";
import { EARLY_JOIN_ROOM_ACK_TIMEOUT_MS } from "./join-timeouts";
import type { JoinMode } from "./types";

const OPENINGS_AT_ONCE = 6;
const OPENING_REFILL_MS = 10_000;

export type IntendedJoin = {
  roomId: string;
  isHost: boolean;
  joinMode: JoinMode;
  user?: { id?: string; email?: string | null; name?: string | null };
  createsMeeting?: boolean;
};

export type EarlyConnection = {
  joinInfo: JoinInfoAnswer;
  receivedAt: number;
  takeSocket: () => Socket | null;
};

type Held = {
  key: string;
  request: AbortController;
  expiry: ReturnType<typeof setTimeout>;
  expiresAt: number;
  ready: Promise<EarlyConnection | null>;
};

type EarlyConnectionSources = {
  askToJoin: (join: IntendedJoin, signal: AbortSignal) => Promise<JoinInfoAnswer>;
  openSocket: (joinInfo: JoinInfoAnswer, signal: AbortSignal) => Promise<Socket>;
};

const keyOf = ({ roomId, isHost, joinMode, user }: IntendedJoin): string => {
  const account = user?.id && !user.id.startsWith("guest-") ? [user.id, user.email ?? null] : null;
  return JSON.stringify([roomId, isHost, joinMode, account, user?.name?.trim() ?? ""]);
};

const whenAborted = (signal: AbortSignal): Promise<null> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve(null);
    else signal.addEventListener("abort", () => resolve(null), { once: true });
  });

export const createEarlyConnections = ({ askToJoin, openSocket }: EarlyConnectionSources) => {
  let held: Held | null = null;
  let openings = OPENINGS_AT_ONCE;
  let refilledAt = Date.now();

  const mayOpen = (): boolean => {
    const refills = Math.floor((Date.now() - refilledAt) / OPENING_REFILL_MS);
    if (refills > 0) {
      openings = Math.min(OPENINGS_AT_ONCE, openings + refills);
      refilledAt += refills * OPENING_REFILL_MS;
    }
    if (openings === 0) return false;
    openings -= 1;
    return true;
  };

  const drop = (): void => {
    if (!held) return;
    const { expiry, request } = held;
    held = null;
    clearTimeout(expiry);
    request.abort();
  };

  const open = async (join: IntendedJoin, signal: AbortSignal): Promise<EarlyConnection | null> => {
    const joinInfo = await askToJoin(join, signal);
    const receivedAt = Date.now();
    const socket = await openSocket(joinInfo, signal).catch((error: unknown) => {
      if (error instanceof Error && error.message === EARLY_CONNECTION_REFUSED) return null;
      throw error;
    });
    if (signal.aborted) {
      socket?.disconnect();
      return null;
    }
    let taken = false;
    signal.addEventListener("abort", () => {
      if (!taken) socket?.disconnect();
    });
    socket?.on("disconnect", () => {
      if (!taken && !signal.aborted) drop();
    });
    return {
      joinInfo,
      receivedAt,
      takeSocket: () => {
        if (signal.aborted) return null;
        taken = true;
        drop();
        return socket?.connected ? socket : null;
      },
    };
  };

  const isHeld = (): boolean => held !== null && Date.now() < held.expiresAt;

  const getReady = (join: IntendedJoin): void => {
    const key = keyOf(join);
    if (held?.key === key && isHeld()) return;
    drop();
    if (!mayOpen()) return;
    const request = new AbortController();
    const mine: Held = {
      key,
      request,
      expiry: setTimeout(drop, EARLY_CONNECTION_LIFETIME_MS),
      expiresAt: Date.now() + EARLY_CONNECTION_LIFETIME_MS,
      ready: open(join, request.signal).catch(() => {
        if (held === mine) drop();
        return null;
      }),
    };
    held = mine;
  };

  const keepOnly = (joins: readonly IntendedJoin[]): void => {
    if (held && !joins.map(keyOf).includes(held.key)) drop();
  };

  const find = async (join: IntendedJoin): Promise<EarlyConnection | null> => {
    if (held?.key !== keyOf(join) || Date.now() >= held.expiresAt) {
      drop();
      return null;
    }
    const { request, ready } = held;
    const tooSlow = setTimeout(() => {
      if (held?.request === request) drop();
    }, EARLY_JOIN_ROOM_ACK_TIMEOUT_MS);
    const found = await Promise.race([ready, whenAborted(request.signal)]);
    clearTimeout(tooSlow);
    return request.signal.aborted ? null : found;
  };

  return { getReady, isHeld, keepOnly, find, drop };
};

export type EarlyConnections = ReturnType<typeof createEarlyConnections>;
