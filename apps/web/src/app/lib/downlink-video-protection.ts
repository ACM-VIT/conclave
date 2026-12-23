export type DownlinkVideoProtectionMode = "active" | "paused" | "probing";

export type DownlinkVideoProtectionState = {
  consumerId: string | null;
  mode: DownlinkVideoProtectionMode;
  starvedSinceMs: number | null;
  healthySinceMs: number | null;
  pausedAtMs: number | null;
  probeStartedAtMs: number | null;
  probeAttempt: number;
};

export type DownlinkVideoProtectionInput = {
  consumerId: string;
  nowMs: number;
  hasTelemetry: boolean;
  producerPaused: boolean;
  externallyPaused?: boolean;
  hasSelectableLayers: boolean;
  consumerOnlyScore: number | null;
  producerScore: number | null;
  hasCurrentLayers: boolean;
  receiveRttMs: number | null;
  receivePacketLoss: number | null;
  availableIncomingBitrateBps: number | null;
  emergencyMode: boolean;
};

export const INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE: DownlinkVideoProtectionState =
  {
    consumerId: null,
    mode: "active",
    starvedSinceMs: null,
    healthySinceMs: null,
    pausedAtMs: null,
    probeStartedAtMs: null,
    probeAttempt: 0,
  };

export const DOWNLINK_STARVATION_HOLD_MS = 3_500;
export const DOWNLINK_FAST_RESUME_BITRATE_BPS = 180_000;
export const DOWNLINK_FAST_RESUME_HOLD_MS = 2_500;
export const DOWNLINK_PROBE_BACKOFF_MS = [12_000, 20_000, 35_000] as const;
export const DOWNLINK_PROBE_GRACE_MS = 1_500;
export const DOWNLINK_PROBE_HEALTHY_HOLD_MS = 2_500;
export const DOWNLINK_PROBE_FAIL_HOLD_MS = 3_000;
export const DOWNLINK_PROBE_MAX_DURATION_MS = 6_500;

const MIN_HEALTHY_PRODUCER_SCORE = 5;
const MIN_HEALTHY_CONSUMER_SCORE = 5;
const SEVERE_DOWNLINK_RTT_MS = 600;
const SEVERE_DOWNLINK_LOSS = 0.04;
const MAX_CALM_PROBE_RTT_MS = 350;
const MAX_CALM_PROBE_LOSS = 0.04;
const MAX_HEALTHY_RTT_MS = 450;

const getProbeBackoffMs = (attempt: number): number => {
  const index = Math.min(
    Math.max(0, attempt),
    DOWNLINK_PROBE_BACKOFF_MS.length - 1,
  );
  return DOWNLINK_PROBE_BACKOFF_MS[index];
};

const isDownlinkAudioCalm = (input: DownlinkVideoProtectionInput): boolean =>
  (input.receiveRttMs === null || input.receiveRttMs <= MAX_CALM_PROBE_RTT_MS) &&
  (input.receivePacketLoss === null ||
    input.receivePacketLoss < MAX_CALM_PROBE_LOSS);

export const isDownlinkVideoStarved = (
  input: DownlinkVideoProtectionInput,
): boolean => {
  if (!input.hasTelemetry || input.producerPaused) {
    return false;
  }
  if (
    input.producerScore !== null &&
    input.producerScore < MIN_HEALTHY_PRODUCER_SCORE
  ) {
    return false;
  }
  const layersDropped = input.hasSelectableLayers && !input.hasCurrentLayers;
  const sfuDroppedLayers =
    layersDropped &&
    input.consumerOnlyScore !== null &&
    input.consumerOnlyScore <= 2;
  const sfuConsumerCollapsed =
    input.consumerOnlyScore !== null && input.consumerOnlyScore <= 1;
  const severeDownlinkQueue =
    input.receiveRttMs !== null &&
    input.receiveRttMs >= SEVERE_DOWNLINK_RTT_MS &&
    ((input.receivePacketLoss !== null &&
      input.receivePacketLoss >= SEVERE_DOWNLINK_LOSS) ||
      input.emergencyMode ||
      layersDropped ||
      (input.consumerOnlyScore !== null && input.consumerOnlyScore <= 3));
  return sfuDroppedLayers || sfuConsumerCollapsed || severeDownlinkQueue;
};

const isDownlinkVideoHealthy = (
  input: DownlinkVideoProtectionInput,
): boolean =>
  input.hasTelemetry &&
  !input.producerPaused &&
  (!input.hasSelectableLayers || input.hasCurrentLayers) &&
  (input.hasSelectableLayers
    ? input.consumerOnlyScore === null ||
      input.consumerOnlyScore >= MIN_HEALTHY_CONSUMER_SCORE
    : input.consumerOnlyScore !== null &&
      input.consumerOnlyScore >= MIN_HEALTHY_CONSUMER_SCORE) &&
  (input.receiveRttMs === null || input.receiveRttMs < MAX_HEALTHY_RTT_MS) &&
  (input.receivePacketLoss === null ||
    input.receivePacketLoss < SEVERE_DOWNLINK_LOSS);

export const stepDownlinkVideoProtection = (
  previousState: DownlinkVideoProtectionState | null | undefined,
  input: DownlinkVideoProtectionInput,
): DownlinkVideoProtectionState => {
  const state: DownlinkVideoProtectionState =
    previousState && previousState.consumerId === input.consumerId
      ? previousState
      : {
          ...INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
          consumerId: input.consumerId,
        };

  if (input.producerPaused) {
    return {
      ...INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      consumerId: input.consumerId,
    };
  }

  if (input.externallyPaused) {
    if (state.mode === "active") {
      return state.starvedSinceMs === null
        ? state
        : { ...state, starvedSinceMs: null };
    }
    if (state.mode === "paused") {
      const pausedAtMs = state.pausedAtMs ?? input.nowMs;
      return state.healthySinceMs === null && state.pausedAtMs !== null
        ? state
        : { ...state, healthySinceMs: null, pausedAtMs };
    }
    return {
      consumerId: input.consumerId,
      mode: "paused",
      starvedSinceMs: null,
      healthySinceMs: null,
      pausedAtMs: state.pausedAtMs ?? input.nowMs,
      probeStartedAtMs: null,
      probeAttempt: state.probeAttempt,
    };
  }

  const starved = isDownlinkVideoStarved(input);
  const healthy = isDownlinkVideoHealthy(input);
  const calmAudio = isDownlinkAudioCalm(input);

  if (state.mode === "active") {
    if (!starved) {
      return state.starvedSinceMs === null
        ? state
        : { ...state, starvedSinceMs: null };
    }
    const starvedSinceMs = state.starvedSinceMs ?? input.nowMs;
    if (input.nowMs - starvedSinceMs >= DOWNLINK_STARVATION_HOLD_MS) {
      return {
        consumerId: input.consumerId,
        mode: "paused",
        starvedSinceMs: null,
        healthySinceMs: null,
        pausedAtMs: input.nowMs,
        probeStartedAtMs: null,
        probeAttempt: 0,
      };
    }
    return { ...state, starvedSinceMs };
  }

  if (state.mode === "paused") {
    const fastResumeReady =
      input.availableIncomingBitrateBps !== null &&
      input.availableIncomingBitrateBps >= DOWNLINK_FAST_RESUME_BITRATE_BPS &&
      calmAudio;
    if (fastResumeReady) {
      const healthySinceMs = state.healthySinceMs ?? input.nowMs;
      if (input.nowMs - healthySinceMs >= DOWNLINK_FAST_RESUME_HOLD_MS) {
        return {
          ...INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
          consumerId: input.consumerId,
        };
      }
      return { ...state, healthySinceMs };
    }

    const pausedAtMs = state.pausedAtMs ?? input.nowMs;
    const backoffMs = getProbeBackoffMs(state.probeAttempt);
    if (calmAudio && input.nowMs - pausedAtMs >= backoffMs) {
      return {
        consumerId: input.consumerId,
        mode: "probing",
        starvedSinceMs: null,
        healthySinceMs: null,
        pausedAtMs,
        probeStartedAtMs: input.nowMs,
        probeAttempt: state.probeAttempt,
      };
    }
    return state.healthySinceMs === null && state.pausedAtMs !== null
      ? state
      : { ...state, healthySinceMs: null, pausedAtMs };
  }

  const probeStartedAtMs = state.probeStartedAtMs ?? input.nowMs;
  const elapsedProbeMs = input.nowMs - probeStartedAtMs;
  const healthySinceMs = healthy ? (state.healthySinceMs ?? input.nowMs) : null;

  if (
    healthy &&
    healthySinceMs !== null &&
    input.nowMs - healthySinceMs >= DOWNLINK_PROBE_HEALTHY_HOLD_MS
  ) {
    return {
      ...INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      consumerId: input.consumerId,
    };
  }

  if (elapsedProbeMs >= DOWNLINK_PROBE_MAX_DURATION_MS) {
    return {
      consumerId: input.consumerId,
      mode: "paused",
      starvedSinceMs: null,
      healthySinceMs: null,
      pausedAtMs: input.nowMs,
      probeStartedAtMs: null,
      probeAttempt: state.probeAttempt + 1,
    };
  }

  if (healthy) {
    return {
      ...state,
      probeStartedAtMs,
      healthySinceMs,
      starvedSinceMs: null,
    };
  }

  if (elapsedProbeMs >= DOWNLINK_PROBE_GRACE_MS && starved) {
    const starvedSinceMs = state.starvedSinceMs ?? input.nowMs;
    if (input.nowMs - starvedSinceMs >= DOWNLINK_PROBE_FAIL_HOLD_MS) {
      return {
        consumerId: input.consumerId,
        mode: "paused",
        starvedSinceMs: null,
        healthySinceMs: null,
        pausedAtMs: input.nowMs,
        probeStartedAtMs: null,
        probeAttempt: state.probeAttempt + 1,
      };
    }
    return {
      ...state,
      probeStartedAtMs,
      starvedSinceMs,
      healthySinceMs: null,
    };
  }

  return {
    ...state,
    probeStartedAtMs,
    healthySinceMs: null,
    starvedSinceMs: starved ? state.starvedSinceMs : null,
  };
};
