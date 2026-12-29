export type UplinkSample = {
  estimateBps: number | null;
  rttMs: number | null;
  speechResendsPerSecond: number;
};

export type UplinkReportMarks = {
  estimateBps: number | null;
  pairResponses: number;
  audioReportAt: number;
  speechResends: number;
  speechCountedAt: number;
};

export type WeakUplinkCamera =
  | { camera: "sending"; usualRttMs: number | null; weakSinceMs: number | null }
  | { camera: "paused"; usualRttMs: number | null; trialAtMs: number }
  | { camera: "trial"; usualRttMs: number | null; sinceMs: number };

const WEAK_ESTIMATE_BPS = 65_000;
const ROOMY_ESTIMATE_BPS = 90_000;
const WEAK_FOR_MS = 2_000;
const TRIAL_AFTER_MS = 5_000;
const TRIAL_MS = 10_000;
const HARMFUL_RESENDS_PER_SECOND = 20;
const RTT_RISE_TO_PAUSE_MS = 400;
const RTT_RISE_TO_END_TRIAL_MS = 250;
const USUAL_RTT_DRIFT = 1.02;

export const INITIAL_WEAK_UPLINK_CAMERA: WeakUplinkCamera = {
  camera: "sending",
  usualRttMs: null,
  weakSinceMs: null,
};

export const NO_UPLINK_REPORTS: UplinkReportMarks = {
  estimateBps: null,
  pairResponses: 0,
  audioReportAt: 0,
  speechResends: 0,
  speechCountedAt: 0,
};

const learnRtt = (usualRttMs: number | null, rttMs: number | null): number | null =>
  rttMs === null || usualRttMs === null
    ? (rttMs ?? usualRttMs)
    : Math.min(rttMs, usualRttMs * USUAL_RTT_DRIFT);

const suffers = (
  { rttMs, speechResendsPerSecond }: UplinkSample,
  usualRttMs: number | null,
  rttRiseMs: number,
): boolean =>
  speechResendsPerSecond >= HARMFUL_RESENDS_PER_SECOND ||
  (rttMs !== null && usualRttMs !== null && rttMs >= usualRttMs + rttRiseMs);

export const stepWeakUplinkCamera = (
  state: WeakUplinkCamera,
  sample: UplinkSample,
  nowMs: number,
): WeakUplinkCamera => {
  const estimateBps = sample.estimateBps ?? Number.POSITIVE_INFINITY;
  const pause = (): WeakUplinkCamera => ({
    camera: "paused",
    usualRttMs: null,
    trialAtMs: nowMs + TRIAL_AFTER_MS,
  });

  switch (state.camera) {
    case "sending": {
      if (estimateBps > WEAK_ESTIMATE_BPS) {
        return {
          camera: "sending",
          usualRttMs: learnRtt(state.usualRttMs, sample.rttMs),
          weakSinceMs: null,
        };
      }
      const weakSinceMs = state.weakSinceMs ?? nowMs;
      return nowMs - weakSinceMs >= WEAK_FOR_MS &&
        suffers(sample, state.usualRttMs, RTT_RISE_TO_PAUSE_MS)
        ? pause()
        : { ...state, weakSinceMs };
    }
    case "paused": {
      const usualRttMs = learnRtt(state.usualRttMs, sample.rttMs);
      return nowMs >= state.trialAtMs
        ? { camera: "trial", usualRttMs, sinceMs: nowMs }
        : { ...state, usualRttMs };
    }
    case "trial": {
      if (suffers(sample, state.usualRttMs, RTT_RISE_TO_END_TRIAL_MS)) return pause();
      return estimateBps >= ROOMY_ESTIMATE_BPS || nowMs - state.sinceMs >= TRIAL_MS
        ? { camera: "sending", usualRttMs: state.usualRttMs, weakSinceMs: null }
        : state;
    }
  }
};

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export const readUplinkSample = (
  report: RTCStatsReport,
  marks: UplinkReportMarks,
): { sample: UplinkSample; marks: UplinkReportMarks } => {
  const sample: UplinkSample = {
    estimateBps: marks.estimateBps,
    rttMs: null,
    speechResendsPerSecond: 0,
  };
  const next = { ...marks, speechResends: 0 };
  const noteRtt = (seconds: number | null) => {
    if (seconds === null) return;
    sample.rttMs = Math.max(sample.rttMs ?? 0, seconds * 1000);
  };
  report.forEach((row: Record<string, unknown>) => {
    if (row.type === "candidate-pair" && row.nominated === true) {
      sample.estimateBps = finite(row.availableOutgoingBitrate) ?? sample.estimateBps;
      const responses = finite(row.responsesReceived) ?? 0;
      if (responses !== marks.pairResponses) {
        next.pairResponses = responses;
        noteRtt(finite(row.currentRoundTripTime));
      }
    }
    if (row.type === "remote-inbound-rtp" && row.kind === "audio") {
      const reportAt = finite(row.timestamp) ?? 0;
      if (reportAt > marks.audioReportAt) {
        next.audioReportAt = Math.max(next.audioReportAt, reportAt);
        noteRtt(finite(row.roundTripTime));
      }
    }
    if (row.type === "outbound-rtp" && row.kind === "audio") {
      next.speechResends += finite(row.retransmittedPacketsSent) ?? 0;
      next.speechCountedAt = Math.max(next.speechCountedAt, finite(row.timestamp) ?? 0);
    }
  });
  next.estimateBps = sample.estimateBps;
  const countedForMs = next.speechCountedAt - marks.speechCountedAt;
  if (marks.speechCountedAt > 0 && countedForMs > 0) {
    sample.speechResendsPerSecond =
      (Math.max(0, next.speechResends - marks.speechResends) * 1000) / countedForMs;
  }
  return { sample, marks: next };
};
