import { describe, expect, it } from "vitest";
import {
  INITIAL_UPLINK_VIDEO_PROTECTION_STATE,
  UPLINK_CONGESTION_HOLD_MS,
  UPLINK_FAST_RESUME_HOLD_MS,
  UPLINK_PROBE_BACKOFF_RESET_AFTER_MS,
  UPLINK_PROBE_COOLDOWN_MS,
  UPLINK_PROBE_HEALTHY_HOLD_MS,
  UPLINK_PROBE_MAX_DURATION_MS,
  UPLINK_PROBE_TRIAL_FAIL_HOLD_MS,
  UPLINK_PROBE_TRIAL_PASS_MS,
  UPLINK_PROBE_WARMUP_GRACE_MS,
  UPLINK_SEVERE_STARVATION_HOLD_MS,
  stepUplinkVideoProtection,
  type UplinkVideoProtectionSample,
} from "../src/app/lib/uplink-video-protection";

const healthySample = (
  overrides: Partial<UplinkVideoProtectionSample> = {},
): UplinkVideoProtectionSample => ({
  availableOutgoingBitrateBps: 1_500_000,
  publishRttMs: 25,
  publishPacketLoss: 0,
  videoBandwidthLimited: false,
  cameraActive: true,
  ...overrides,
});

describe("ADR 0038: stepUplinkVideoProtection", () => {
  it("stays active on healthy, 150 kbps, and lossy links that can carry survival video", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const samples: UplinkVideoProtectionSample[] = [
      healthySample({ availableOutgoingBitrateBps: 3_800_000, publishRttMs: 12 }),
      healthySample({
        availableOutgoingBitrateBps: 55_000,
        publishRttMs: 110,
        videoBandwidthLimited: true,
      }),
      healthySample({
        availableOutgoingBitrateBps: 96_000,
        publishRttMs: 220,
        videoBandwidthLimited: true,
      }),
      healthySample({
        availableOutgoingBitrateBps: 1_200_000,
        publishRttMs: 18,
        publishPacketLoss: 0.15,
      }),
    ];

    for (let i = 0; i < 30; i += 1) {
      state = stepUplinkVideoProtection(
        state,
        samples[i % samples.length],
        i * 1_000,
      );
      expect(state.mode).toBe("active");
    }
  });

  it("pauses after sustained severe BWE starvation (<= 50 kbps for 3s)", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const starved = healthySample({
      availableOutgoingBitrateBps: 35_000,
      publishRttMs: 850,
      publishPacketLoss: 0.14,
      videoBandwidthLimited: true,
    });

    state = stepUplinkVideoProtection(state, starved, 10_000);
    expect(state.mode).toBe("active");
    state = stepUplinkVideoProtection(
      state,
      starved,
      10_000 + UPLINK_SEVERE_STARVATION_HOLD_MS - 1,
    );
    expect(state.mode).toBe("active");
    state = stepUplinkVideoProtection(
      state,
      starved,
      10_000 + UPLINK_SEVERE_STARVATION_HOLD_MS,
    );
    expect(state.mode).toBe("paused");
  });

  it("pauses on sustained bandwidth-limited congestion collapse even when BWE hovers at 58 kbps", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const congested = healthySample({
      availableOutgoingBitrateBps: 58_000,
      publishRttMs: 850,
      publishPacketLoss: 0.12,
      videoBandwidthLimited: true,
    });

    state = stepUplinkVideoProtection(state, congested, 5_000);
    state = stepUplinkVideoProtection(
      state,
      congested,
      5_000 + UPLINK_CONGESTION_HOLD_MS - 1,
    );
    expect(state.mode).toBe("active");
    state = stepUplinkVideoProtection(
      state,
      congested,
      5_000 + UPLINK_CONGESTION_HOLD_MS,
    );
    expect(state.mode).toBe("paused");
  });

  it("does not pause during a 150 kbps step-down transient (67-73 kbps BWE with brief RTT spike)", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const stepDownTransient = healthySample({
      availableOutgoingBitrateBps: 68_000,
      publishRttMs: 970,
      publishPacketLoss: 0.35,
      videoBandwidthLimited: true,
    });

    for (let t = 0; t <= 12_000; t += 1_000) {
      state = stepUplinkVideoProtection(state, stepDownTransient, t);
      expect(state.mode).toBe("active");
    }
  });

  it("probes upwards with exponential backoff when audio is healthy and recovers cleanly when link heals", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const starved = healthySample({
      availableOutgoingBitrateBps: 33_000,
      publishRttMs: 900,
      publishPacketLoss: 0.12,
      videoBandwidthLimited: true,
    });

    state = stepUplinkVideoProtection(state, starved, 0);
    state = stepUplinkVideoProtection(
      state,
      starved,
      UPLINK_SEVERE_STARVATION_HOLD_MS,
    );
    expect(state.mode).toBe("paused");

    const quietAudioOnly = healthySample({
      availableOutgoingBitrateBps: 33_000,
      publishRttMs: 18,
      publishPacketLoss: 0,
      videoBandwidthLimited: false,
    });
    const probe1At =
      UPLINK_SEVERE_STARVATION_HOLD_MS + UPLINK_PROBE_COOLDOWN_MS[0];
    state = stepUplinkVideoProtection(state, quietAudioOnly, probe1At - 1);
    expect(state.mode).toBe("paused");
    state = stepUplinkVideoProtection(state, quietAudioOnly, probe1At);
    expect(state.mode).toBe("probing");

    const probeFailStart = probe1At + UPLINK_PROBE_WARMUP_GRACE_MS;
    state = stepUplinkVideoProtection(state, quietAudioOnly, probeFailStart);
    expect(state.mode).toBe("probing");
    const probe1FailedAt = probeFailStart + UPLINK_PROBE_TRIAL_FAIL_HOLD_MS;
    state = stepUplinkVideoProtection(state, quietAudioOnly, probe1FailedAt);
    expect(state.mode).toBe("paused");
    expect(state.probeAttempts).toBe(1);

    state = stepUplinkVideoProtection(
      state,
      quietAudioOnly,
      probe1FailedAt + UPLINK_PROBE_COOLDOWN_MS[0],
    );
    expect(state.mode).toBe("paused");

    const probe2At = probe1FailedAt + UPLINK_PROBE_COOLDOWN_MS[1];
    state = stepUplinkVideoProtection(state, quietAudioOnly, probe2At);
    expect(state.mode).toBe("probing");

    const recovered150k = healthySample({
      availableOutgoingBitrateBps: 85_000,
      publishRttMs: 40,
      publishPacketLoss: 0,
      videoBandwidthLimited: true,
    });
    const promotedAt = probe2At + UPLINK_PROBE_TRIAL_PASS_MS;
    state = stepUplinkVideoProtection(state, recovered150k, promotedAt);
    expect(state.mode).toBe("active");
    expect(state.probeAttempts).toBe(1);

    state = stepUplinkVideoProtection(
      state,
      recovered150k,
      promotedAt + UPLINK_PROBE_BACKOFF_RESET_AFTER_MS,
    );
    expect(state.probeAttempts).toBe(0);
  });

  it("resumes fast from paused when BWE recovers above 140 kbps and resets when camera turns off", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const starved = healthySample({ availableOutgoingBitrateBps: 30_000 });
    state = stepUplinkVideoProtection(state, starved, 0);
    state = stepUplinkVideoProtection(
      state,
      starved,
      UPLINK_SEVERE_STARVATION_HOLD_MS,
    );
    expect(state.mode).toBe("paused");

    const healed = healthySample({ availableOutgoingBitrateBps: 200_000 });
    state = stepUplinkVideoProtection(state, healed, 5_000);
    expect(state.mode).toBe("paused");
    state = stepUplinkVideoProtection(
      state,
      healed,
      5_000 + UPLINK_FAST_RESUME_HOLD_MS,
    );
    expect(state.mode).toBe("active");

    state = stepUplinkVideoProtection(state, starved, 10_000);
    state = stepUplinkVideoProtection(
      state,
      starved,
      10_000 + UPLINK_SEVERE_STARVATION_HOLD_MS,
    );
    expect(state.mode).toBe("paused");

    state = stepUplinkVideoProtection(
      state,
      healthySample({ cameraActive: false }),
      15_000,
    );
    expect(state.mode).toBe("active");
    expect(state.probeAttempts).toBe(0);
  });

  it("ends recovery probes by the hard deadline under alternating healthy and starved readings", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const starved = healthySample({
      availableOutgoingBitrateBps: 33_000,
      publishRttMs: 900,
      publishPacketLoss: 0.12,
      videoBandwidthLimited: true,
    });
    const healthyProbe = healthySample({
      availableOutgoingBitrateBps: 85_000,
      publishRttMs: 45,
      publishPacketLoss: 0,
      videoBandwidthLimited: true,
    });
    const quietAudioOnly = healthySample({
      availableOutgoingBitrateBps: 33_000,
      publishRttMs: 18,
      publishPacketLoss: 0,
      videoBandwidthLimited: false,
    });

    state = stepUplinkVideoProtection(state, starved, 0);
    state = stepUplinkVideoProtection(
      state,
      starved,
      UPLINK_SEVERE_STARVATION_HOLD_MS,
    );
    const probeAt =
      UPLINK_SEVERE_STARVATION_HOLD_MS + UPLINK_PROBE_COOLDOWN_MS[0];
    state = stepUplinkVideoProtection(state, quietAudioOnly, probeAt);
    expect(state.mode).toBe("probing");

    const schedule: Array<[number, UplinkVideoProtectionSample]> = [
      [2_000, starved],
      [3_500, healthyProbe],
      [5_000, starved],
      [6_500, healthyProbe],
      [8_000, starved],
      [9_500, healthyProbe],
    ];
    for (const [offsetMs, sample] of schedule) {
      state = stepUplinkVideoProtection(state, sample, probeAt + offsetMs);
      expect(state.mode).toBe("probing");
    }

    state = stepUplinkVideoProtection(
      state,
      healthyProbe,
      probeAt + UPLINK_PROBE_MAX_DURATION_MS,
    );
    expect(state.mode).toBe("paused");
    expect(state.probeAttempts).toBe(1);
  });

  it("requires sustained healthy samples after a warmup blip before promoting a probe", () => {
    let state = INITIAL_UPLINK_VIDEO_PROTECTION_STATE;
    const starved = healthySample({ availableOutgoingBitrateBps: 30_000 });
    const quietAudioOnly = healthySample({
      availableOutgoingBitrateBps: 30_000,
      publishRttMs: 20,
      publishPacketLoss: 0,
    });
    const recovered = healthySample({
      availableOutgoingBitrateBps: 90_000,
      publishRttMs: 35,
      publishPacketLoss: 0,
      videoBandwidthLimited: true,
    });

    state = stepUplinkVideoProtection(state, starved, 0);
    state = stepUplinkVideoProtection(
      state,
      starved,
      UPLINK_SEVERE_STARVATION_HOLD_MS,
    );
    const probeAt =
      UPLINK_SEVERE_STARVATION_HOLD_MS + UPLINK_PROBE_COOLDOWN_MS[0];
    state = stepUplinkVideoProtection(state, quietAudioOnly, probeAt);
    expect(state.mode).toBe("probing");

    state = stepUplinkVideoProtection(state, starved, probeAt + 4_500);
    expect(state.mode).toBe("probing");
    state = stepUplinkVideoProtection(state, recovered, probeAt + 5_000);
    expect(state.mode).toBe("probing");
    state = stepUplinkVideoProtection(
      state,
      recovered,
      probeAt + UPLINK_PROBE_TRIAL_PASS_MS,
    );
    expect(state.mode).toBe("probing");
    state = stepUplinkVideoProtection(
      state,
      recovered,
      probeAt + 5_000 + UPLINK_PROBE_HEALTHY_HOLD_MS,
    );
    expect(state.mode).toBe("active");
  });
});
