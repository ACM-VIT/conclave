# 0038. Protect speech on starved uplinks and enable downlink audio NACK

- Status: Accepted
- Date: 2026-12-23

## Context

Measured in the per-participant weak-network rig (`up_80`, `loss_15_rand`, `loss_15_burst`):

- On an 80 kbps uplink (`up_80`), Chromium's VP8 base simulcast layer (`q`, 320x180) has an encoder bitrate floor around 75-95 kbps and continues sending media alongside Opus even after `availableOutgoingBitrate` collapses to 30-41 kbps and RTT climbs above 700-3,800 ms. Queue overflow triggers an audio retransmission storm (up to 61% of outbound audio packets retransmitted), 14-22% audio concealment and 1-2 s jitter buffer delay. On a 150 kbps uplink (`up_150`), `availableOutgoingBitrate` oscillates between 52 and 109 kbps with 0% loss and low RTT, so 180p video and audio both fit cleanly.
- On 15% burst packet loss (`loss_15_burst`), uplink audio (`opusNack: true`) held 1.3% concealment while downlink audio suffered 9.15% concealment. Mediasoup's `consumerTransport.consume()` defaults `enableRtx` to `producer.kind === "video"`, which strips `{ type: "nack" }` from audio consumers even though the router Opus codec declares RTCP NACK support.

## Decision

- Pause outbound camera RTP encodings (`encodings[i].active = false`) via `RTCRtpSender.setParameters()` when uplink starvation persists (`availableOutgoingBitrate <= 50 kbps` for 3 s, or bandwidth-limited video with RTT `>= 800 ms`, loss `>= 8%`, and BWE `<= 60 kbps` for 10 s). Keep the local `MediaStreamTrack` live and `isCameraOff` unchanged so self-view and device-intent ownership (ADR 0026) remain intact and `media-path-recovery` treats the camera as quiet rather than undelivered.
- Track each webcam producer's authoritative `UplinkVideoProtectionMode` inside `webcam-codec.ts` (`getWebcamProducerAdaptivePublishMode`). Only adaptive publish control updates that mode; secondary profile updates (camera settings, `contentHint`, quality switches, or track repairs) inherit the producer's active mode instead of re-enabling paused encodings, and the outbound stall watchdog ignores producers intentionally paused for speech protection.
- While paused, calmly probe upwards with exponential backoff (25 s, 45 s, 60 s) when audio RTT `< 250 ms` and loss `< 3%`, enforcing explicit survival limits (`<= 80 kbps`, `<= 12 fps`, and 180p capture-adjusted downscaling) across simulcast, single-layer (Safari/H.264), VP9 SVC, and fallback encoding paths during probing, requiring sustained healthy samples (`>= 3 s` after the 6 s minimum) to promote, and ending every probe by a hard `10 s` deadline (`UPLINK_PROBE_MAX_DURATION_MS`) even under alternating healthy and starved readings. Resume immediately if `availableOutgoingBitrate >= 140 kbps` persists for 3 s.
- Pass `enableRtx: true` to `consumerTransport.consume()` in the SFU so mediasoup preserves Opus RTCP NACK feedback and downlink audio retransmission buffering.

## Consequences

- Speech stays clear on 80 kbps uplinks without requiring user intervention, while 150 kbps uplinks keep video active.
- Video automatically returns if the uplink recovers, without getting stuck in audio-only mode or letting a settings update or probe undo speech protection.
- Downlink audio on lossy networks recovers lost packets via NACK alongside Opus in-band FEC. Revisit if NACK traffic ever adds measurable delay on high-RTT (>400 ms) lossy links.

## Alternatives considered

- **Calling `producer.pause()`:** rejected because `mediasoup-client` sets `track.enabled = false`, breaking shared self-view and colliding with ADR 0026 user device intent.
- **Lowering `maxBitrate` on the VP8 base layer instead of setting `active: false`:** rejected because libwebrtc's VP8 encoder floors around 70-95 kbps at 320x180 and still overflows an 80 kbps link.
- **Relying on Opus FEC alone on downlinks:** rejected because FEC cannot recover multi-packet bursts (9.15% baseline concealment vs 1.3% with NACK on uplink).

## Code

- `apps/web/src/app/lib/uplink-video-protection.ts`: `stepUplinkVideoProtection`, `INITIAL_UPLINK_VIDEO_PROTECTION_STATE`, `UplinkVideoProtectionMode`, `UPLINK_PROBE_MAX_DURATION_MS`, `UPLINK_PROBE_HEALTHY_HOLD_MS`
- `apps/web/src/app/lib/webcam-codec.ts`: `applyWebcamProducerNetworkProfile`, `getWebcamProducerAdaptivePublishMode`, `UPLINK_PROBE_SURVIVAL_MAX_BITRATE_BPS`, `UPLINK_PROBE_SURVIVAL_MAX_FRAMERATE`, `requestVideoSenderKeyFrame`
- `apps/web/src/app/hooks/useAdaptivePublishQuality.ts`: `useAdaptivePublishQuality`, `shouldUseProducerTransportNetworkProfile`
- `apps/web/src/app/hooks/useMeetMedia.ts`: `useMeetMedia`
- `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `registerMediaHandlers`
- `apps/web/test/uplink-video-protection.test.ts`: `ADR 0038: stepUplinkVideoProtection`
- `apps/web/test/webcam-codec.test.ts`: `ADR 0038: authoritative adaptive publish mode and survival probe caps`
- `apps/web/test/adaptive-publish-quality-hook.test.tsx`: `ADR 0038: uplink audio-first video protection`
- `packages/sfu/test/media-consumer-generation-controls.test.ts`: `ADR 0038: enables RTX and NACK feedback when consuming audio producers`
