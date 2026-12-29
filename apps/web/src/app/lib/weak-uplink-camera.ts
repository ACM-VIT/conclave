export type UplinkSample = {
  estimateBps: number | null;
  rttMs: number | null;
  audioLoss: number | null;
};

export type UplinkReportMarks = {
  pairResponses: number;
  audioReportAt: number;
};

type SpeechPath = { rttMs: number | null; loss: number };

export type WeakUplinkCamera =
  | { camera: "sending"; usual: SpeechPath; weakSinceMs: number | null }
  | { camera: "paused"; usual: SpeechPath; trialAtMs: number }
  | { camera: "trial"; usual: SpeechPath; sinceMs: number };

const WEAK_ESTIMATE_BPS = 65_000;
const ROOMY_ESTIMATE_BPS = 200_000;
const WEAK_FOR_MS = 2_000;
const TRIAL_AFTER_MS = 7_000;
const TRIAL_MS = 10_000;
const LOSS_RISE = 0.1;
const RTT_RISE_TO_PAUSE_MS = 400;
const RTT_RISE_TO_END_TRIAL_MS = 250;
const USUAL_RTT_DRIFT = 1.02;

const UNKNOWN_PATH: SpeechPath = { rttMs: null, loss: 0 };

export const INITIAL_WEAK_UPLINK_CAMERA: WeakUplinkCamera = {
  camera: "sending",
  usual: UNKNOWN_PATH,
  weakSinceMs: null,
};

export const NO_UPLINK_REPORTS: UplinkReportMarks = {
  pairResponses: 0,
  audioReportAt: 0,
};

const learn = (usual: SpeechPath, { rttMs, audioLoss }: UplinkSample): SpeechPath => ({
  rttMs:
    rttMs === null || usual.rttMs === null
      ? (rttMs ?? usual.rttMs)
      : Math.min(rttMs, usual.rttMs * USUAL_RTT_DRIFT),
  loss: audioLoss === null ? usual.loss : (usual.loss + audioLoss) / 2,
});

const suffers = (
  { rttMs, audioLoss }: UplinkSample,
  usual: SpeechPath,
  rttRiseMs: number,
): boolean =>
  (audioLoss !== null && audioLoss >= usual.loss + LOSS_RISE) ||
  (rttMs !== null && usual.rttMs !== null && rttMs >= usual.rttMs + rttRiseMs);

export const stepWeakUplinkCamera = (
  state: WeakUplinkCamera,
  sample: UplinkSample,
  nowMs: number,
): WeakUplinkCamera => {
  const estimateBps = sample.estimateBps ?? Number.POSITIVE_INFINITY;
  const pause = (): WeakUplinkCamera => ({
    camera: "paused",
    usual: UNKNOWN_PATH,
    trialAtMs: nowMs + TRIAL_AFTER_MS,
  });

  switch (state.camera) {
    case "sending": {
      if (estimateBps > WEAK_ESTIMATE_BPS) {
        return { camera: "sending", usual: learn(state.usual, sample), weakSinceMs: null };
      }
      const weakSinceMs = state.weakSinceMs ?? nowMs;
      return nowMs - weakSinceMs >= WEAK_FOR_MS &&
        suffers(sample, state.usual, RTT_RISE_TO_PAUSE_MS)
        ? pause()
        : { ...state, weakSinceMs };
    }
    case "paused": {
      const usual = learn(state.usual, sample);
      return estimateBps >= ROOMY_ESTIMATE_BPS || nowMs >= state.trialAtMs
        ? { camera: "trial", usual, sinceMs: nowMs }
        : { ...state, usual };
    }
    case "trial": {
      if (estimateBps < ROOMY_ESTIMATE_BPS) {
        if (suffers(sample, state.usual, RTT_RISE_TO_END_TRIAL_MS)) return pause();
        if (nowMs - state.sinceMs < TRIAL_MS) return state;
      }
      return { camera: "sending", usual: state.usual, weakSinceMs: null };
    }
  }
};

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export const readUplinkSample = (
  report: RTCStatsReport,
  marks: UplinkReportMarks,
): { sample: UplinkSample; marks: UplinkReportMarks } => {
  const sample: UplinkSample = { estimateBps: null, rttMs: null, audioLoss: null };
  const next = { ...marks };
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
        const loss = finite(row.fractionLost);
        if (loss !== null) sample.audioLoss = Math.max(sample.audioLoss ?? 0, loss);
      }
    }
  });
  return { sample, marks: next };
};
