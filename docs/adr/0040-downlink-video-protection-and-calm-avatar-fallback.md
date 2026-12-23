# 0040. Downlink video starvation protection, calm avatar fallback, and 800 kbps SFU initial BWE

Status: Accepted

## Context

On severely constrained downlinks (80-150 kbps, or 6-participant calls with a degraded viewer), three compounding problems damaged speech and froze the screen:

1. In `emergencyMode`, `getDesiredPreferences` returned `paused: false` for non-focus remote webcams, letting multiple cameras compete with audio on a single viewer downlink.
2. When mediasoup's Transport-CC estimator dropped a consumer's `currentLayers` to `null` on an 80 kbps downlink, leaving the webcam consumer unpaused kept mediasoup's probator sending padding bursts into the saturated queue, pinning RTT near 800-1,300 ms and causing 5-11% audio loss.
3. `getRenderableParticipantVideoStream` ignored `isVideoAdaptivelyPaused`, and remote tiles had no frame-stall detector, leaving the last frozen video frame on screen indefinitely while promotional coachmarks (`New filters to check out!`) popped over the call.
4. SFU consumer transports defaulted `initialAvailableOutgoingBitrate` to `4_000_000` bps, blasting a multi-megabit startup burst into constrained downlinks and causing >1,500 ms RTT spikes and burst audio loss on join.

## Decision

1. Pause non-focus webcams (`paused: true`) in `emergencyMode` so audio and the focus camera get the full constrained downlink.
2. Add `stepDownlinkVideoProtection` in `apps/web/src/app/lib/downlink-video-protection.ts` wired into `useAdaptiveConsumerPreferences`. When SFU telemetry shows downlink starvation (`currentLayers` absent or `consumerOnlyScore <= 1` while `producerScore >= 5` and `!producerPaused`, or severe receive RTT >= 600 ms with loss/emergency/dropped layers) for 3.5 s, pause the webcam consumer to silence mediasoup probator traffic and protect audio. Probe recovery calmly on base layer `0` with `[12s, 20s, 35s]` backoff (or resume after 2.5 s if incoming bitrate >= 180 kbps), ignoring sender-side pauses (`producerScore < 5`).
3. Return `null` from `getRenderableParticipantVideoStream` for adaptively paused webcams (never screen shares), add `useRemoteVideoStall` (`requestVideoFrameCallback`, 3.5 s stall threshold for non-screen-share webcams) keeping `<video>` mounted with `opacity-0` so Chromium decodes the first resumed frame immediately, show the solid avatar tile with subtle `"Video paused for audio"` text, and suppress promotional coachmarks via `suppressPromotionalTips` while degraded or paused.
4. Lower the default `SFU_WEBRTC_INITIAL_OUTGOING_BITRATE` in `packages/sfu/config/config.ts` from `4_000_000` to `800_000` bps.

## Consequences

- Downlinks at 80-150 kbps and degraded multi-party viewers shed starved webcam traffic cleanly instead of oscillating probator bursts against Opus audio.
- Remote video stalls (whether sender-paused or downlink-paused) resolve cleanly to the participant avatar within 3.5 s and recover immediately when frames resume.
- Good links ramp from 800 kbps to full HD within ~1-2 s via Transport-CC without startup queue bursts on slow links.

## Code

- `apps/web/src/app/lib/downlink-video-protection.ts`: `stepDownlinkVideoProtection`, `isDownlinkVideoStarved`, `INITIAL_DOWNLINK_VIDEO_PROTECTION_STATE`, `DownlinkVideoProtectionMode`
- `apps/web/src/app/lib/adaptive-consumer-score.ts`: `readConsumerScore`, `readProducerScore`
- `apps/web/src/app/hooks/useAdaptiveConsumerPreferences.ts`: `useAdaptiveConsumerPreferences`, `getDesiredPreferences`
- `apps/web/src/app/lib/participant-media.ts`: `getRenderableParticipantVideoStream`
- `apps/web/src/app/hooks/useRemoteVideoStall.ts`: `useRemoteVideoStall`, `REMOTE_VIDEO_STALL_MS`
- `apps/web/src/app/components/ParticipantVideo.tsx`
- `apps/web/src/app/components/GridLayout.tsx`
- `apps/web/src/app/components/ControlsBar.tsx`
- `apps/web/src/app/components/MeetsMainContent.tsx`
- `packages/sfu/config/config.ts`: `initialAvailableOutgoingBitrate`
