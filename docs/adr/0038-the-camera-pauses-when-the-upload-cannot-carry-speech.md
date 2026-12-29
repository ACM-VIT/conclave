# 0038. The camera pauses when the upload cannot carry speech

- Status: Accepted
- Date: 2026-12-29

## Context

On an upload of about 80 kbps the camera delivers nothing: viewers see 0 to 1 frames per second. It still breaks up the speech beside it, because Chrome keeps resending lost video packets.

Measured with a real Chrome and a shaped link:

- **A stopped layer keeps sending.** After every layer went to `active: false`, Chrome 156 still sent 100 to 300 kbps of resent video for about 10 seconds.
- **An inactive transceiver stops at once.** `producer.pause()` with `zeroRtpOnPause` took video, including resends, to zero within a second.
- **Old reports look like new ones.** Chrome keeps the last `remote-inbound-rtp` row of a stopped layer for as long as the sender exists. We saw rows 112 seconds old with 90% loss. Healthy streams report at least every 1.5 seconds.
- **The bandwidth estimate alone cannot tell when the link is back.** With only speech on the link there is little to measure, so the estimate stays near 30 kbps on a link that is open again.

## Decision

`useWeakUplinkCamera` alone decides whether the camera sends, and `producer.paused` is that decision.

- **Pause** when the estimate stays at or below 65 kbps for 2 seconds and speech suffers: 10% more of it is lost, or the round trip is 400 ms longer, than is normal for this link.
- **Try again** 7 seconds after every pause, whatever the readings say. The camera sends normally during the trial.
- **End a trial** as soon as speech suffers more than it did without the camera: 10% more loss, or a round trip 250 ms longer.
- **Keep the camera on** after 10 seconds without harm, or at once when the estimate reaches 90 kbps, more than a 100 kbps link ever gives beside speech. What the link did without the camera is then its new normal, so a link that stays slower or lossier does not pause the camera again.

The person's own tile says "Others can't see you" from the pause until a trial succeeds. Their own picture keeps running behind it.

## Consequences

- Code that writes encodings, such as network profiles, screen share, camera settings and top-layer parking ([ADR 0056](0056-a-camera-parks-its-top-layer-by-bitrate.md)), needs no knowledge of the pause. None of those writes can start an inactive transceiver.
- Media recovery and the camera watchdog already ignore a paused producer. The pause also clears the camera from the streams recovery counts as failing ([ADR 0025](0025-media-recovery-state-records-what-happened.md)).
- The app starts no camera swap or capture restore while the camera is held back. mediasoup-client runs one operation at a time and holds the queue until the server answers, so a swap on a dying link would delay the next pause.
- A swap that was already waiting for the server when the link failed still delays the first pause.
- A camera producer that anything else creates during a pause is paused at the next check, within a second.
- Muting does not bring the camera back, so the first words after unmuting stay clear.
- A browser that gives no `availableOutgoingBitrate` never pauses.
- During a failed trial the round trip rises for about 3 seconds.
- If Chrome drops queued resends when a layer turns inactive, or measures a link that carries only speech, revisit the pause and the trial.

## Alternatives considered

- **Set every layer to `active: false`:** the resends go on, and each writer of encodings has to know about the pause.
- **Return only when the estimate says there is room:** it does not rise without video, so the camera can stay off for the rest of the call.
- **Compare the round trip with a fixed limit:** a person whose normal round trip is 280 ms or more never gets the camera back.
- **Pause on the estimate alone:** the estimate also stays low for a while after the link recovers, so the camera would pause again.

## Code

- `apps/web/src/app/lib/weak-uplink-camera.ts`: `stepWeakUplinkCamera`, `readUplinkSample`
- `apps/web/src/app/hooks/useWeakUplinkCamera.ts`: `useWeakUplinkCamera`
- `apps/web/src/app/lib/webcam-codec.ts`: `WEBCAM_PAUSE_OPTIONS`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `forgetCameraDelivery`
- `apps/web/src/app/hooks/useAdaptivePublishQuality.ts`: `isCameraHeldBack`
- `apps/web/src/app/hooks/useConnectionQuality.ts`: `RECEIVER_REPORT_MAX_AGE_MS`
- `apps/web/src/app/components/HeldBackCameraNotice.tsx`
- `apps/web/test/weak-uplink-camera-hook.test.tsx`, `apps/web/test/webcam-pause.test.ts`
