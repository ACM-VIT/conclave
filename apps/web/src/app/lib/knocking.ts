import type { ConnectionState } from "./types";

const IN_TRANSIT: ReadonlySet<ConnectionState> = new Set([
  "connecting",
  "connected",
  "joining",
  "reconnecting",
]);

export const isInTransit = (state: ConnectionState): boolean => IN_TRANSIT.has(state);

export const settledConnectionState = (
  settled: ConnectionState,
  next: ConnectionState,
): ConnectionState => (IN_TRANSIT.has(next) ? settled : next);

export const isKnocking = (
  current: ConnectionState,
  settled: ConnectionState,
): boolean =>
  current === "waiting" || (settled === "waiting" && IN_TRANSIT.has(current));
