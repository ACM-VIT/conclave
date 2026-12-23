# 0038. Protect speech on starved uplinks and enable downlink audio NACK

- Status: Accepted
- Date: 2026-12-23

## Context

Measured in the per-participant weak-network rig (`up_80`, `loss_15_rand`, `loss_15_burst`):

- On an 80 kbps uplink (`up_80`), Chromium's VP8 base simulcast layer (`q`, 320x180) has an encoder bitrate floor around 75-95 kbps and continues sending media alongside Opus even after `availableOutgoingBitrate` collapses to 30-41 kbps and RTT climbs above 700-3,800 ms. Queue overflow triggers an audio retransmission storm (up to 61% of outbound audio packets retransmitted), 14-22% audio concealment and 1-2 s jitter buffer delay. On a 150 kbps uplink (`up_150`), `availableOutgoingBitrate` oscillates between 52 and 109 kbps with 0% loss and low RTT, so 180p video and audio both fit cleanly.
- On 15% burst packet loss (`loss_15_burst`), uplink audio (`opusNack: true`) held 1.3% concealment while downlink audio suffered 9.15% concealment. Mediasoup's `consumerTransport.consume()` defaults `enableRtx` to `producer.kind === "video"`, which strips `{ type: "nack" }` from audio consumers even though the router Opus codec declares RTCP NACK support.

## Decision

- Pause outbound camera RTP encodings (`encodings[i].active = false`) via `RTCRtpSender.setParameters()` when uplink starvation persists (`availableOutgoingBitrate <= 50 kbps` for 3 s, or bandwidth-limited video with RTT `>= 800 ms`, loss `>= 8%`, and BWE `<= 60 kbps` for 10 s). Keep the local `MediaStreamTrack` live and `isCameraOff` unchanged so self-view and device-intent ownership (ADR 0026) remain intact and `media-path-recovery` treats the camera as quiet rather than undelivered.
- While paused, calmly probe upwards with exponential backoff (25 s, 45 s, 60 s) when audio RTT `< 250 ms` and loss `< 3%`, re-enabling only the survival base layer (`q`) during a 6 s trial and requesting a key frame on resume. Resume immediately if `availableOutgoingBitrate >= 140 kbps` persists for 3 s.
- Pass `enableRtx: true` to `consumerTransport.consume()` in the SFU so mediasoup preserves Opus RTCP NACK feedback and downlink audio retransmission buffering.

## Consequences

- Speech stays clear on 80 kbps uplinks without requiring user intervention, while 150 kbps uplinks keep video active.
- Video automatically returns if the uplink recovers, without getting stuck in audio-only mode.
- Downlink audio on lossy networks recovers lost packets via NACK alongside Opus in-band FEC. Revisit if NACK traffic ever adds measurable delay on high-RTT (>400 ms) lossy links.

## Alternatives considered

- **Calling `producer.pause()`:** rejected because `mediasoup-client` sets `track.enabled = false`, breaking shared self-view and colliding with ADR 0026 user device intent.
- **Lowering `maxBitrate` on the VP8 base layer instead of setting `active: false`:** rejected because libwebrtc's VP8 encoder floors around 70-95 kbps at 320x180 and still overflows an 80 kbps link.
- **Relying on Opus FEC alone on downlinks:** rejected because FEC cannot recover multi-packet bursts (9.15% baseline concealment vs 1.3% with NACK on uplink).

## Code

- `apps/web/src/app/lib/uplink-video-protection.ts`: `stepUplinkVideoProtection`, `INITIAL_UPLINK_VIDEO_PROTECTION_STATE`, `UplinkVideoProtectionMode`
- `apps/web/src/app/lib/webcam-codec.ts`: `applyWebcamProducerNetworkProfile`, `requestVideoSenderKeyFrame`
- `apps/web/src/app/hooks/useAdaptivePublishQuality.ts`: `useAdaptivePublishQuality`, `shouldUseProducerTransportNetworkProfile`
- `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `registerMediaHandlers`
- `apps/web/test/uplink-video-protection.test.ts`: `ADR 0038: stepUplinkVideoProtection`
- `apps/web/test/adaptive-publish-quality-hook.test.tsx`: `ADR 0038: uplink audio-first video protection`
- `packages/sfu/test/media-consumer-generation-controls.test.ts`: `ADR 0038: enables RTX and NACK feedback when consuming audio producers`
