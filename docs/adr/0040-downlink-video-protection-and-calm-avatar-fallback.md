# 0040. Downlink video starvation protection, calm avatar fallback, and 800 kbps SFU initial BWE

Status: Accepted

## Context

On severely constrained downlinks (80-150 kbps, or 6-participant calls with a degraded viewer), three compounding problems damaged speech and froze the screen:

1. In `emergencyMode`, `getDesiredPreferences` returned `paused: false` for non-focus remote webcams, letting multiple cameras compete with audio on a single viewer downlink.
2. When mediasoup's Transport-CC estimator dropped a consumer's `currentLayers` to `null` on an 80 kbps downlink, leaving the webcam consumer unpaused kept mediasoup's probator sending padding bursts into the saturated queue, pinning RTT near 800-1,300 ms and causing 5-11% audio loss.
3. `getRenderableParticipantVideoStream` ignored `isVideoAdaptivelyPaused`, and remote tiles had no frame-stall detector, leaving the last frozen video frame on screen indefinitely while promotional coachmarks (`New filters to check out!`) popped over the call.
4. SFU consumer transports defaulted `initialAvailableOutgoingBitrate` to `4_000_000` bps, blasting a multi-megabit startup burst into constrained downlinks and causing >1,500 ms RTT spikes and burst audio loss on join.

## Decision

1. Route every webcam consumer pause decision through one authoritative check (`resolveWebcamConsumerPause` in `useAdaptiveConsumerPreferences.ts`) so emergency non-focus pauses, downlink starvation pauses, Data Saver off-stage parking, and screen-share/poor offscreen parking cannot bypass or undo one another. When another policy parks a webcam (`externallyPaused: true`), `stepDownlinkVideoProtection` preserves any existing starvation pause and backoff timers without collecting false starvation evidence while parked.
2. Add `stepDownlinkVideoProtection` in `apps/web/src/app/lib/downlink-video-protection.ts` wired into `useAdaptiveConsumerPreferences`. When SFU telemetry shows downlink starvation (`currentLayers` absent on layered consumers or `consumerOnlyScore <= 1` while `producerScore >= 5` and `!producerPaused`, or severe receive RTT >= 600 ms with loss/emergency/dropped layers) for 3.5 s, pause the webcam consumer to silence mediasoup probator traffic and protect audio. Detect `hasSelectableLayers` from the consumer's actual RTP encodings (`consumerHasSelectableLayers`) so single-layer consumers (Safari/H.264) recover on `consumerOnlyScore` without requiring `currentLayers`. Probe recovery calmly on base layer `0` with `[12s, 20s, 35s]` backoff (or resume after 2.5 s if incoming bitrate >= 180 kbps), enforcing `DOWNLINK_PROBE_MAX_DURATION_MS` before returning any continuing probe state so alternating healthy/starved readings always end by the deadline.
3. Return `null` from `getRenderableParticipantVideoStream` for adaptively paused webcams (never screen shares), add `useRemoteVideoStall` (`requestVideoFrameCallback`, 3.5 s stall threshold for non-screen-share webcams, pre-paint `useLayoutEffect` first-frame gate keyed by stream identity) keeping `<video>` mounted with `opacity-0` so Chromium decodes the first resumed frame immediately, reattach portrait backdrops when resuming from placeholder, render the existing quiet `#18181b` + `<Avatar />` tile chrome matching iOS/Android `RemoteVideoHealthPolicy` and camera-off web tiles without novel captions, and suppress promotional coachmarks via `suppressPromotionalTips` while degraded or paused.
4. Lower the default `SFU_WEBRTC_INITIAL_OUTGOING_BITRATE` in `packages/sfu/config/config.ts` (`DEFAULT_INITIAL_AVAILABLE_OUTGOING_BITRATE_BPS` / `resolveInitialAvailableOutgoingBitrate`) from `4_000_000` to `800_000` bps while preserving explicit environment overrides.

## Consequences

- Downlinks at 80-150 kbps and degraded multi-party viewers shed starved webcam traffic cleanly instead of oscillating probator bursts against Opus audio, including when Data Saver is active or when cameras are single-layer.
- Remote video stalls (whether sender-paused or downlink-paused) resolve cleanly to the participant avatar within 3.5 s with no open-gate blank flash and recover immediately (including portrait blurred backdrops) when frames resume.
- Good links ramp from 800 kbps to full HD within ~1-2 s via Transport-CC without startup queue bursts on slow links.

## Code

- `apps/web/src/app/lib/downlink-video-protection.ts`: `stepDownlinkVideoProtection`, `isDownlinkVideoStarved`, `INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE`, `DownlinkVideoProtectionMode`, `DOWNLINK_PROBE_MAX_DURATION_MS`
- `apps/web/src/app/lib/adaptive-consumer-score.ts`: `readConsumerScore`, `readProducerScore`
- `apps/web/src/app/hooks/useAdaptiveConsumerPreferences.ts`: `useAdaptiveConsumerPreferences`, `getDesiredPreferences`, `consumerHasSelectableLayers`
- `apps/web/src/app/lib/participant-media.ts`: `getRenderableParticipantVideoStream`
- `apps/web/src/app/hooks/useRemoteVideoStall.ts`: `useRemoteVideoStall`, `REMOTE_VIDEO_STALL_MS`
- `apps/web/src/app/components/ParticipantVideo.tsx`
- `apps/web/src/app/components/GridLayout.tsx`
- `apps/web/src/app/components/ControlsBar.tsx`
- `apps/web/src/app/components/MeetsMainContent.tsx`
- `packages/sfu/config/config.ts`: `DEFAULT_INITIAL_AVAILABLE_OUTGOING_BITRATE_BPS`, `resolveInitialAvailableOutgoingBitrate`, `initialAvailableOutgoingBitrate`
