export type UplinkSample = {
  estimateBps: number | null;
  rttMs: number | null;
  speechResendsPerSecond: number;
};

export type UplinkReportMarks = {
  estimateBps: number | null;
  pairId: string | null;
  pairResponses: number;
  audioReportAt: number;
  speechResends: number;
  speechCountedAt: number;
};

export type WeakUplinkCamera =
  | { camera: "sending"; usualRttMs: number | null; weakSinceMs: number | null; suffered: boolean }
  | { camera: "paused"; usualRttMs: number | null; sinceMs: number }
  | { camera: "trial"; usualRttMs: number | null; sinceMs: number };

const WEAK_ESTIMATE_BPS = 65_000;
const ROOMY_ESTIMATE_BPS = 90_000;
const WEAK_FOR_MS = 2_000;
const TRIAL_AFTER_MS = 5_000;
const TRIAL_AT_LATEST_MS = 10_000;
const TRIAL_MS = 10_000;
const HARMFUL_RESENDS_PER_SECOND = 20;
const RTT_RISE_TO_PAUSE_MS = 400;
const RTT_RISE_TO_END_TRIAL_MS = 250;
const USUAL_RTT_DRIFT = 1.02;

const sending = (usualRttMs: number | null): WeakUplinkCamera => ({
  camera: "sending",
  usualRttMs,
  weakSinceMs: null,
  suffered: false,
});

export const INITIAL_WEAK_UPLINK_CAMERA = sending(null);

export const NO_UPLINK_REPORTS: UplinkReportMarks = {
  estimateBps: null,
  pairId: null,
  pairResponses: 0,
  audioReportAt: 0,
  speechResends: 0,
  speechCountedAt: 0,
};

const lowestRtt = (usualRttMs: number | null, rttMs: number | null): number | null =>
  rttMs === null || usualRttMs === null
    ? (rttMs ?? usualRttMs)
    : Math.min(rttMs, usualRttMs);

const learnRtt = (usualRttMs: number | null, rttMs: number | null): number | null =>
  lowestRtt(
    usualRttMs === null ? null : Math.max(usualRttMs * USUAL_RTT_DRIFT, usualRttMs + 1),
    rttMs,
  );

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
    sinceMs: nowMs,
  });

  switch (state.camera) {
    case "sending": {
      if (estimateBps > WEAK_ESTIMATE_BPS) {
        return sending(learnRtt(state.usualRttMs, sample.rttMs));
      }
      const weakSinceMs = state.weakSinceMs ?? nowMs;
      const usualRttMs = lowestRtt(state.usualRttMs, sample.rttMs);
      const suffered = state.suffered || suffers(sample, usualRttMs, RTT_RISE_TO_PAUSE_MS);
      return suffered && nowMs - weakSinceMs >= WEAK_FOR_MS
        ? pause()
        : { ...state, usualRttMs, weakSinceMs, suffered };
    }
    case "paused": {
      const usualRttMs = learnRtt(state.usualRttMs, sample.rttMs);
      const pausedForMs = nowMs - state.sinceMs;
      const isCalm = !suffers(sample, usualRttMs, RTT_RISE_TO_END_TRIAL_MS);
      return pausedForMs >= (isCalm ? TRIAL_AFTER_MS : TRIAL_AT_LATEST_MS)
        ? { camera: "trial", usualRttMs, sinceMs: nowMs }
        : { ...state, usualRttMs };
    }
    case "trial": {
      if (suffers(sample, state.usualRttMs, RTT_RISE_TO_END_TRIAL_MS)) return pause();
      return (sample.estimateBps ?? 0) >= ROOMY_ESTIMATE_BPS || nowMs - state.sinceMs >= TRIAL_MS
        ? sending(state.usualRttMs)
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
  let selectedPairId: unknown;
  report.forEach((row: Record<string, unknown>) => {
    if (row.type === "transport") selectedPairId = row.selectedCandidatePairId ?? selectedPairId;
  });
  report.forEach((row: Record<string, unknown>, id) => {
    if (row.type === "candidate-pair" && id === selectedPairId) {
      sample.estimateBps = finite(row.availableOutgoingBitrate) ?? sample.estimateBps;
      const responses = finite(row.responsesReceived) ?? 0;
      if (id !== marks.pairId || responses !== marks.pairResponses) {
        next.pairId = id;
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
