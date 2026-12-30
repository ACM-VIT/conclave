import type { RateLimit } from "@conclave/apps-sdk/authority/server";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { EARLY_CONNECTION_REFUSED } from "@conclave/meeting-core/early-connection";
import { RateBuckets } from "../apps/authority/rate.js";
import { networkOf } from "../webinarCodeGuesses.js";
import { getSocketAuthUser } from "./auth.js";

export type EarlySocketLimits = {
  onServer: number;
  onNetwork: number;
  perPerson: number;
  networkOpens: RateLimit;
  personOpens: RateLimit;
  lifetimeMs: number;
};

const LIMITS: EarlySocketLimits = {
  onServer: 1_000,
  onNetwork: 200,
  perPerson: 4,
  networkOpens: { burst: 200, perSecond: 5 },
  personOpens: { burst: 12, perSecond: 1 / 5 },
  lifetimeMs: 75_000,
};
const BUDGETS_CLEANED_AT = 1_000;
const MOST_BUDGETS = 10_000;

const isEarly = (socket: Socket): boolean => socket.handshake.auth.early === true;

const personOf = (socket: Socket): string => {
  const user = getSocketAuthUser(socket);
  return String(user?.guestProof ?? user?.email ?? user?.userId ?? user?.sessionId);
};

export const limitEarlySockets = (
  io: SocketIOServer,
  limits: EarlySocketLimits = LIMITS,
): void => {
  const waiting = new Map<string, number>();
  const budgets = new RateBuckets(BUDGETS_CLEANED_AT, MOST_BUDGETS);
  const count = (key: string, change: number) => {
    const next = (waiting.get(key) ?? 0) + change;
    if (next > 0) waiting.set(key, next);
    else waiting.delete(key);
  };
  const claimsOf = (socket: Socket) => {
    const person = `person ${personOf(socket)}`;
    const network = `network ${networkOf(socket)}`;
    return [
      { key: "server", most: limits.onServer },
      { key: network, most: limits.onNetwork, opens: limits.networkOpens },
      { key: person, most: limits.perPerson, opens: limits.personOpens },
    ];
  };

  io.use((socket, next) => {
    if (!isEarly(socket)) return next();
    const claims = claimsOf(socket);
    const hasRoom = claims.every(({ key, most }) => (waiting.get(key) ?? 0) < most);
    const spends = claims.flatMap(({ key, opens }) => (opens ? [[key, opens] as const] : []));
    if (!hasRoom || !budgets.takeAll(spends, Date.now()).ok) {
      return next(new Error(EARLY_CONNECTION_REFUSED));
    }
    next();
  });

  io.on("connection", (socket) => {
    if (!isEarly(socket)) return;
    const keys = claimsOf(socket).map(({ key }) => key);
    keys.forEach((key) => count(key, 1));
    const unused = setTimeout(() => socket.disconnect(true), limits.lifetimeMs);
    unused.unref();
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(unused);
      keys.forEach((key) => count(key, -1));
    };
    socket.once("joinRoom", settle);
    socket.once("disconnect", settle);
  });
};
