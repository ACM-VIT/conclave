import { MEDIA_PATH_STATS_DEADLINE_MS } from "./media-path-recovery";
import { withDeadline } from "./with-deadline";

export const HEARING_TICK_MS = 1_000;
export const LATE_TICK_MS = 2_500;
export const PATH_SILENCE_MS = 2_500;
export const PATH_UNANSWERED_CHECKS = 5;
export const LINE_QUIET_MS = 6_500;
export const LINE_ANSWER_MS = 3_000;
export const LINE_PATIENCE_MS = 10_000;
export const SILENT_PATH_REPEAT_MS = 30_000;
export const WAKE_GAP_MS = 5_000;
export const HIDDEN_WAKE_GAP_MS = 90_000;

export const isWake = (gapMs: number, isHidden: boolean): boolean =>
  gapMs >= (isHidden ? HIDDEN_WAKE_GAP_MS : WAKE_GAP_MS);

type ConnectivityStat = {
  type?: string;
  requestsSent?: number;
  responsesReceived?: number;
  bytesReceived?: number;
  currentRoundTripTime?: number;
};

export type PathCounters = { asked: number; heard: number; roundTripMs: number };

export const readPathCounters = (stats: Iterable<ConnectivityStat>): PathCounters => {
  const counters: PathCounters = { asked: 0, heard: 0, roundTripMs: 0 };
  for (const stat of stats) {
    if (stat.type !== "candidate-pair") continue;
    counters.asked += stat.requestsSent ?? 0;
    counters.heard += (stat.responsesReceived ?? 0) + (stat.bytesReceived ?? 0);
    counters.roundTripMs = Math.max(
      counters.roundTripMs,
      (stat.currentRoundTripTime ?? 0) * 1_000,
    );
  }
  return counters;
};

export const readTransport = async (transport: {
  getStats: () => Promise<RTCStatsReport>;
}): Promise<PathCounters | null> => {
  try {
    const stats = await withDeadline(transport.getStats(), MEDIA_PATH_STATS_DEADLINE_MS);
    return readPathCounters(stats.values());
  } catch {
    return null;
  }
};

export type PathHearing = {
  transportId: string;
  at: number;
  counters: PathCounters;
  isConnected: boolean;
  heardAt: number;
  unanswered: number;
  wasOpen: boolean;
  isSilent: boolean;
};

export type PathTick = {
  transportId: string;
  at: number;
  counters: PathCounters;
  connectionState: string;
};

const startListening = (
  { transportId, at, counters, connectionState }: PathTick,
  isSilent: boolean,
): PathHearing => {
  const isOpen = connectionState === "connected";
  return {
    transportId,
    at,
    counters,
    isConnected: isOpen,
    heardAt: at,
    unanswered: 0,
    wasOpen: isOpen,
    isSilent: isSilent && !isOpen,
  };
};

export const listenToPath = (before: PathHearing | null, tick: PathTick): PathHearing => {
  if (before?.transportId !== tick.transportId) {
    return startListening(tick, before?.isSilent ?? false);
  }
  const { transportId, at, counters, connectionState } = tick;
  const isConnected = connectionState === "connected";
  const isHeard =
    counters.heard > before.counters.heard || (isConnected && !before.isConnected);
  const listening = { transportId, at, counters, isConnected };
  if (isHeard) {
    return { ...listening, heardAt: at, unanswered: 0, wasOpen: true, isSilent: false };
  }
  const { wasOpen } = before;
  if (at - before.at > LATE_TICK_MS) {
    return { ...listening, heardAt: at, unanswered: 0, wasOpen, isSilent: before.isSilent };
  }
  const unanswered = before.unanswered + Math.max(0, counters.asked - before.counters.asked);
  const isGivenUp = connectionState === "disconnected" || connectionState === "failed";
  const isUnanswered =
    unanswered >= PATH_UNANSWERED_CHECKS &&
    at - before.heardAt >= PATH_SILENCE_MS + 2 * counters.roundTripMs;
  return {
    ...listening,
    heardAt: before.heardAt,
    unanswered,
    wasOpen,
    isSilent: before.isSilent || (wasOpen && (isGivenUp || isUnanswered)),
  };
};

export type LineHearing = {
  heardAt: number;
  question: { askedAt: number; patienceMs: number } | null;
};

export const hearLine = (at: number): LineHearing => ({ heardAt: at, question: null });

export const askLine = (line: LineHearing, at: number): LineHearing =>
  line.question ? line : { ...line, question: { askedAt: at, patienceMs: LINE_PATIENCE_MS } };

export const askLineAfterWaking = (at: number): LineHearing => ({
  heardAt: at,
  question: { askedAt: at, patienceMs: LINE_ANSWER_MS },
});

const isUnansweredFor = ({ question }: LineHearing, ms: number, now: number): boolean =>
  question !== null && now - question.askedAt >= ms;

export type CallHearing = {
  paths: readonly PathHearing[];
  line: LineHearing;
};

export const isCutOff = ({ paths, line }: CallHearing, now: number): boolean =>
  paths.some(({ isSilent }) => isSilent) ||
  (!paths.some(({ wasOpen }) => wasOpen) && isUnansweredFor(line, LINE_ANSWER_MS, now));

const hearsMedia = ({ paths }: CallHearing): boolean =>
  paths.some(({ wasOpen, isSilent }) => wasOpen && !isSilent);

export const shouldAskLine = (call: CallHearing, now: number): boolean =>
  !hearsMedia(call) &&
  call.line.question === null &&
  now - call.line.heardAt >= LINE_QUIET_MS;

export const shouldGiveUpLine = (call: CallHearing, now: number): boolean =>
  call.line.question !== null &&
  !hearsMedia(call) &&
  isUnansweredFor(call.line, call.line.question.patienceMs, now);
