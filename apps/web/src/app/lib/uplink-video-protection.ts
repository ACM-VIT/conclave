export type UplinkVideoProtectionMode = "active" | "paused" | "probing";

export type UplinkVideoProtectionSample = {
  availableOutgoingBitrateBps: number | null;
  publishRttMs: number | null;
  publishPacketLoss: number | null;
  videoBandwidthLimited: boolean;
  cameraActive: boolean;
};

export type UplinkVideoProtectionState = {
  mode: UplinkVideoProtectionMode;
  enteredAtMs: number;
  severeSinceMs: number | null;
  congestionSinceMs: number | null;
  fastResumeSinceMs: number | null;
  probeFailedSinceMs: number | null;
  probeHealthySinceMs: number | null;
  probeAttempts: number;
};

export const UPLINK_SEVERE_STARVATION_BWE_BPS = 50_000;
export const UPLINK_SEVERE_STARVATION_HOLD_MS = 3_000;
export const UPLINK_CONGESTION_BWE_CEILING_BPS = 60_000;
export const UPLINK_CONGESTION_RTT_MS = 800;
export const UPLINK_CONGESTION_PACKET_LOSS = 0.08;
export const UPLINK_CONGESTION_HOLD_MS = 10_000;
export const UPLINK_FAST_RESUME_BWE_BPS = 140_000;
export const UPLINK_FAST_RESUME_HOLD_MS = 3_000;
export const UPLINK_PROBE_COOLDOWN_MS = [25_000, 45_000, 60_000] as const;
export const UPLINK_PROBE_AUDIO_HEALTHY_MAX_RTT_MS = 250;
export const UPLINK_PROBE_AUDIO_HEALTHY_MAX_LOSS = 0.03;
export const UPLINK_PROBE_WARMUP_GRACE_MS = 2_000;
export const UPLINK_PROBE_TRIAL_PASS_MS = 6_000;
export const UPLINK_PROBE_HEALTHY_HOLD_MS = 3_000;
export const UPLINK_PROBE_MAX_DURATION_MS = 10_000;
export const UPLINK_PROBE_TRIAL_FAIL_RTT_MS = 500;
export const UPLINK_PROBE_TRIAL_FAIL_LOSS = 0.08;
export const UPLINK_PROBE_TRIAL_FAIL_HOLD_MS = 2_500;
export const UPLINK_PROBE_BACKOFF_RESET_AFTER_MS = 20_000;

export const INITIAL_UPLINK_VIDEO_PROTECTION_STATE: UplinkVideoProtectionState = {
  mode: "active",
  enteredAtMs: 0,
  severeSinceMs: null,
  congestionSinceMs: null,
  fastResumeSinceMs: null,
  probeFailedSinceMs: null,
  probeHealthySinceMs: null,
  probeAttempts: 0,
};

const isFinitePositive = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const isFiniteNonNegative = (
  value: number | null | undefined,
): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const getProbeCooldownMs = (probeAttempts: number): number =>
  UPLINK_PROBE_COOLDOWN_MS[
    Math.min(
      Math.max(0, probeAttempts),
      UPLINK_PROBE_COOLDOWN_MS.length - 1,
    )
  ];

const isAudioHealthyForProbe = (sample: UplinkVideoProtectionSample): boolean => {
  const rttHealthy =
    !isFiniteNonNegative(sample.publishRttMs) ||
    sample.publishRttMs < UPLINK_PROBE_AUDIO_HEALTHY_MAX_RTT_MS;
  const lossHealthy =
    !isFiniteNonNegative(sample.publishPacketLoss) ||
    sample.publishPacketLoss < UPLINK_PROBE_AUDIO_HEALTHY_MAX_LOSS;
  return rttHealthy && lossHealthy;
};

const isSevereStarvation = (sample: UplinkVideoProtectionSample): boolean =>
  isFinitePositive(sample.availableOutgoingBitrateBps) &&
  sample.availableOutgoingBitrateBps <= UPLINK_SEVERE_STARVATION_BWE_BPS;

const isSustainedCongestionCollapse = (
  sample: UplinkVideoProtectionSample,
): boolean => {
  if (!sample.videoBandwidthLimited) return false;
  if (
    !isFiniteNonNegative(sample.publishRttMs) ||
    sample.publishRttMs < UPLINK_CONGESTION_RTT_MS
  ) {
    return false;
  }
  const lossHigh =
    isFiniteNonNegative(sample.publishPacketLoss) &&
    sample.publishPacketLoss >= UPLINK_CONGESTION_PACKET_LOSS;
  const bweLow =
    isFinitePositive(sample.availableOutgoingBitrateBps) &&
    sample.availableOutgoingBitrateBps <= UPLINK_CONGESTION_BWE_CEILING_BPS;
  return lossHigh && bweLow;
};

const isProbeFailing = (
  sample: UplinkVideoProtectionSample,
  probeElapsedMs: number,
): boolean => {
  const rttBad =
    isFiniteNonNegative(sample.publishRttMs) &&
    sample.publishRttMs >= UPLINK_PROBE_TRIAL_FAIL_RTT_MS;
  const lossBad =
    isFiniteNonNegative(sample.publishPacketLoss) &&
    sample.publishPacketLoss >= UPLINK_PROBE_TRIAL_FAIL_LOSS;
  const bweStillStarved =
    probeElapsedMs >= UPLINK_PROBE_WARMUP_GRACE_MS &&
    isSevereStarvation(sample);
  return rttBad || lossBad || bweStillStarved;
};

export const stepUplinkVideoProtection = (
  state: UplinkVideoProtectionState,
  sample: UplinkVideoProtectionSample,
  nowMs: number,
): UplinkVideoProtectionState => {
  if (!sample.cameraActive) {
    if (
      state.mode === "active" &&
      state.severeSinceMs === null &&
      state.congestionSinceMs === null &&
      state.fastResumeSinceMs === null &&
      state.probeFailedSinceMs === null &&
      state.probeHealthySinceMs === null &&
      state.probeAttempts === 0
    ) {
      return state;
    }
    return {
      ...INITIAL_UPLINK_VIDEO_PROTECTION_STATE,
      enteredAtMs: nowMs,
    };
  }

  if (state.mode === "active") {
    const severe = isSevereStarvation(sample);
    const congestion = isSustainedCongestionCollapse(sample);
    const severeSinceMs = severe ? (state.severeSinceMs ?? nowMs) : null;
    const congestionSinceMs = congestion
      ? (state.congestionSinceMs ?? nowMs)
      : null;

    if (
      (severeSinceMs !== null &&
        nowMs - severeSinceMs >= UPLINK_SEVERE_STARVATION_HOLD_MS) ||
      (congestionSinceMs !== null &&
        nowMs - congestionSinceMs >= UPLINK_CONGESTION_HOLD_MS)
    ) {
      return {
        mode: "paused",
        enteredAtMs: nowMs,
        severeSinceMs: null,
        congestionSinceMs: null,
        fastResumeSinceMs: null,
        probeFailedSinceMs: null,
        probeHealthySinceMs: null,
        probeAttempts: state.probeAttempts,
      };
    }

    const probeAttempts =
      state.probeAttempts > 0 &&
      state.enteredAtMs > 0 &&
      nowMs - state.enteredAtMs >= UPLINK_PROBE_BACKOFF_RESET_AFTER_MS
        ? 0
        : state.probeAttempts;
    if (
      severeSinceMs === state.severeSinceMs &&
      congestionSinceMs === state.congestionSinceMs &&
      probeAttempts === state.probeAttempts
    ) {
      return state;
    }
    return {
      ...state,
      severeSinceMs,
      congestionSinceMs,
      probeAttempts,
    };
  }

  if (state.mode === "paused") {
    const bweRecovered =
      isFinitePositive(sample.availableOutgoingBitrateBps) &&
      sample.availableOutgoingBitrateBps >= UPLINK_FAST_RESUME_BWE_BPS;
    const fastResumeSinceMs = bweRecovered
      ? (state.fastResumeSinceMs ?? nowMs)
      : null;

    if (
      fastResumeSinceMs !== null &&
      nowMs - fastResumeSinceMs >= UPLINK_FAST_RESUME_HOLD_MS
    ) {
      return {
        mode: "active",
        enteredAtMs: nowMs,
        severeSinceMs: null,
        congestionSinceMs: null,
        fastResumeSinceMs: null,
        probeFailedSinceMs: null,
        probeHealthySinceMs: null,
        probeAttempts: state.probeAttempts,
      };
    }

    const cooldownMs = getProbeCooldownMs(state.probeAttempts);
    if (
      nowMs - state.enteredAtMs >= cooldownMs &&
      isAudioHealthyForProbe(sample)
    ) {
      return {
        mode: "probing",
        enteredAtMs: nowMs,
        severeSinceMs: null,
        congestionSinceMs: null,
        fastResumeSinceMs: null,
        probeFailedSinceMs: null,
        probeHealthySinceMs: nowMs,
        probeAttempts: state.probeAttempts,
      };
    }

    if (fastResumeSinceMs === state.fastResumeSinceMs) {
      return state;
    }
    return {
      ...state,
      fastResumeSinceMs,
    };
  }

  const probeElapsedMs = nowMs - state.enteredAtMs;
  const failing = isProbeFailing(sample, probeElapsedMs);
  if (
    !failing &&
    isFinitePositive(sample.availableOutgoingBitrateBps) &&
    sample.availableOutgoingBitrateBps >= UPLINK_FAST_RESUME_BWE_BPS
  ) {
    return {
      mode: "active",
      enteredAtMs: nowMs,
      severeSinceMs: null,
      congestionSinceMs: null,
      fastResumeSinceMs: null,
      probeFailedSinceMs: null,
      probeHealthySinceMs: null,
      probeAttempts: state.probeAttempts,
    };
  }

  const probeFailedSinceMs = failing
    ? (state.probeFailedSinceMs ?? nowMs)
    : null;
  const probeHealthySinceMs = !failing
    ? (state.probeHealthySinceMs ?? nowMs)
    : null;
  if (
    probeFailedSinceMs !== null &&
    nowMs - probeFailedSinceMs >= UPLINK_PROBE_TRIAL_FAIL_HOLD_MS
  ) {
    return {
      mode: "paused",
      enteredAtMs: nowMs,
      severeSinceMs: null,
      congestionSinceMs: null,
      fastResumeSinceMs: null,
      probeFailedSinceMs: null,
      probeHealthySinceMs: null,
      probeAttempts: state.probeAttempts + 1,
    };
  }

  if (
    !failing &&
    probeElapsedMs >= UPLINK_PROBE_TRIAL_PASS_MS &&
    probeHealthySinceMs !== null &&
    nowMs - probeHealthySinceMs >= UPLINK_PROBE_HEALTHY_HOLD_MS
  ) {
    return {
      mode: "active",
      enteredAtMs: nowMs,
      severeSinceMs: null,
      congestionSinceMs: null,
      fastResumeSinceMs: null,
      probeFailedSinceMs: null,
      probeHealthySinceMs: null,
      probeAttempts: state.probeAttempts,
    };
  }

  if (probeElapsedMs >= UPLINK_PROBE_MAX_DURATION_MS) {
    return {
      mode: "paused",
      enteredAtMs: nowMs,
      severeSinceMs: null,
      congestionSinceMs: null,
      fastResumeSinceMs: null,
      probeFailedSinceMs: null,
      probeHealthySinceMs: null,
      probeAttempts: state.probeAttempts + 1,
    };
  }

  if (
    probeFailedSinceMs === state.probeFailedSinceMs &&
    probeHealthySinceMs === state.probeHealthySinceMs
  ) {
    return state;
  }
  return {
    ...state,
    probeFailedSinceMs,
    probeHealthySinceMs,
  };
};
