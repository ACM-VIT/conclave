import { describe, expect, it } from "vitest";
import {
  DOWNLINK_PROBE_BACKOFF_MS,
  DOWNLINK_PROBE_FAIL_HOLD_MS,
  DOWNLINK_PROBE_GRACE_MS,
  DOWNLINK_PROBE_HEALTHY_HOLD_MS,
  DOWNLINK_PROBE_MAX_DURATION_MS,
  DOWNLINK_STARVATION_HOLD_MS,
  INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
  stepDownlinkVideoProtection,
  type DownlinkVideoProtectionInput,
} from "../src/app/lib/downlink-video-protection";

const baseInput = (
  overrides: Partial<DownlinkVideoProtectionInput> = {},
): DownlinkVideoProtectionInput => ({
  consumerId: "consumer-1",
  nowMs: 1_000,
  hasTelemetry: true,
  producerPaused: false,
  hasSelectableLayers: true,
  consumerOnlyScore: 9,
  producerScore: 9,
  hasCurrentLayers: true,
  receiveRttMs: 25,
  receivePacketLoss: 0,
  availableIncomingBitrateBps: null,
  emergencyMode: false,
  ...overrides,
});

describe("downlink video protection", () => {
  it("stays active on healthy downlinks and ignores sender-side pauses", () => {
    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({ nowMs: 1_000 }),
    );
    expect(state.mode).toBe("active");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 2_000,
        consumerOnlyScore: 0,
        producerScore: 0,
        hasCurrentLayers: false,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 2_000 + DOWNLINK_STARVATION_HOLD_MS + 1_000,
        consumerOnlyScore: 0,
        producerScore: 0,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("active");
  });

  it("pauses when SFU drops downlink layers while sender is healthy", () => {
    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("active");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");
  });

  it("probes recovery after calm backoff and resumes when layers stabilize", () => {
    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");

    const probeStartMs =
      1_000 + DOWNLINK_STARVATION_HOLD_MS + DOWNLINK_PROBE_BACKOFF_MS[0];
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
        receiveRttMs: 20,
        receivePacketLoss: 0,
      }),
    );
    expect(state.mode).toBe("probing");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs + 1_000,
        consumerOnlyScore: 8,
        producerScore: 9,
        hasCurrentLayers: true,
        receiveRttMs: 30,
        receivePacketLoss: 0,
      }),
    );
    expect(state.mode).toBe("probing");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs + 1_000 + DOWNLINK_PROBE_HEALTHY_HOLD_MS,
        consumerOnlyScore: 9,
        producerScore: 9,
        hasCurrentLayers: true,
        receiveRttMs: 30,
        receivePacketLoss: 0,
      }),
    );
    expect(state.mode).toBe("active");
    expect(state.probeAttempt).toBe(0);
  });

  it("backs off calmly when a recovery probe remains starved", () => {
    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    const probe1Start =
      1_000 + DOWNLINK_STARVATION_HOLD_MS + DOWNLINK_PROBE_BACKOFF_MS[0];
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probe1Start,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("probing");

    const starvStart = probe1Start + DOWNLINK_PROBE_GRACE_MS;
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: starvStart,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: starvStart + DOWNLINK_PROBE_FAIL_HOLD_MS,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");
    expect(state.probeAttempt).toBe(1);

    const beforeSecondBackoff =
      starvStart + DOWNLINK_PROBE_FAIL_HOLD_MS + DOWNLINK_PROBE_BACKOFF_MS[0];
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: beforeSecondBackoff,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");

    const atSecondBackoff =
      starvStart + DOWNLINK_PROBE_FAIL_HOLD_MS + DOWNLINK_PROBE_BACKOFF_MS[1];
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: atSecondBackoff,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("probing");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: atSecondBackoff + DOWNLINK_PROBE_MAX_DURATION_MS,
        consumerOnlyScore: 4,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");
    expect(state.probeAttempt).toBe(2);
  });

  it("resets when consumer id changes", () => {
    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        consumerId: "consumer-2",
        nowMs: 10_000,
      }),
    );
    expect(state.mode).toBe("active");
    expect(state.consumerId).toBe("consumer-2");
  });

  it("recovers single-layer consumers cleanly without currentLayers", () => {
    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        hasSelectableLayers: false,
        hasCurrentLayers: false,
        consumerOnlyScore: 1,
        producerScore: 9,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS,
        hasSelectableLayers: false,
        hasCurrentLayers: false,
        consumerOnlyScore: 1,
        producerScore: 9,
      }),
    );
    expect(state.mode).toBe("paused");

    const probeStartMs =
      1_000 + DOWNLINK_STARVATION_HOLD_MS + DOWNLINK_PROBE_BACKOFF_MS[0];
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs,
        hasSelectableLayers: false,
        hasCurrentLayers: false,
        consumerOnlyScore: 1,
        producerScore: 9,
      }),
    );
    expect(state.mode).toBe("probing");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs + 1_000,
        hasSelectableLayers: false,
        hasCurrentLayers: false,
        consumerOnlyScore: 8,
        producerScore: 9,
      }),
    );
    expect(state.mode).toBe("probing");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs + 1_000 + DOWNLINK_PROBE_HEALTHY_HOLD_MS,
        hasSelectableLayers: false,
        hasCurrentLayers: false,
        consumerOnlyScore: 8,
        producerScore: 9,
      }),
    );
    expect(state.mode).toBe("active");
    expect(state.probeAttempt).toBe(0);

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs + 20_000,
        hasSelectableLayers: false,
        hasCurrentLayers: false,
        consumerOnlyScore: 8,
        producerScore: 9,
        receiveRttMs: 700,
        receivePacketLoss: 0,
      }),
    );
    expect(state.mode).toBe("active");
  });

  it("ends recovery probes at the hard deadline under alternating healthy and starved readings", () => {
    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    const probeStartMs =
      1_000 + DOWNLINK_STARVATION_HOLD_MS + DOWNLINK_PROBE_BACKOFF_MS[0];
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("probing");

    const schedule: Array<[number, Partial<DownlinkVideoProtectionInput>]> = [
      [1_500, { consumerOnlyScore: 8, hasCurrentLayers: true }],
      [3_000, { consumerOnlyScore: 0, hasCurrentLayers: false }],
      [4_500, { consumerOnlyScore: 8, hasCurrentLayers: true }],
      [6_000, { consumerOnlyScore: 0, hasCurrentLayers: false }],
    ];
    for (const [offsetMs, overrides] of schedule) {
      state = stepDownlinkVideoProtection(
        state,
        baseInput({ nowMs: probeStartMs + offsetMs, ...overrides }),
      );
      expect(state.mode).toBe("probing");
    }

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeStartMs + DOWNLINK_PROBE_MAX_DURATION_MS,
        consumerOnlyScore: 8,
        hasCurrentLayers: true,
      }),
    );
    expect(state.mode).toBe("paused");
    expect(state.probeAttempt).toBe(1);
  });

  it("preserves starvation pause and backoff timers across external parking without accumulating false starvation", () => {
    let unstarved = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        externallyPaused: true,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    unstarved = stepDownlinkVideoProtection(
      unstarved,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS + 5_000,
        externallyPaused: true,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(unstarved.mode).toBe("active");
    expect(unstarved.starvedSinceMs).toBeNull();

    let state = stepDownlinkVideoProtection(
      INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE,
      baseInput({
        nowMs: 1_000,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");
    const pausedAtMs = state.pausedAtMs;

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS + 2_000,
        externallyPaused: true,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");
    expect(state.pausedAtMs).toBe(pausedAtMs);

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: 1_000 + DOWNLINK_STARVATION_HOLD_MS + 4_000,
        externallyPaused: false,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
        receiveRttMs: 700,
        receivePacketLoss: 0.08,
      }),
    );
    expect(state.mode).toBe("paused");
    expect(state.pausedAtMs).toBe(pausedAtMs);

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs:
          1_000 +
          DOWNLINK_STARVATION_HOLD_MS +
          DOWNLINK_PROBE_BACKOFF_MS[0] +
          1_000,
        externallyPaused: false,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
        receiveRttMs: 700,
        receivePacketLoss: 0.08,
      }),
    );
    expect(state.mode).toBe("paused");

    const probeAt =
      1_000 +
      DOWNLINK_STARVATION_HOLD_MS +
      DOWNLINK_PROBE_BACKOFF_MS[0] +
      2_000;
    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeAt,
        externallyPaused: false,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
        receiveRttMs: 30,
        receivePacketLoss: 0,
      }),
    );
    expect(state.mode).toBe("probing");

    state = stepDownlinkVideoProtection(
      state,
      baseInput({
        nowMs: probeAt + 1_000,
        externallyPaused: true,
        consumerOnlyScore: 0,
        producerScore: 9,
        hasCurrentLayers: false,
      }),
    );
    expect(state.mode).toBe("paused");
    expect(state.pausedAtMs).toBe(pausedAtMs);
  });
});
