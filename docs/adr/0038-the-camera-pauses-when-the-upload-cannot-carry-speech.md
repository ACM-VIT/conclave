# 0038. The camera pauses when the upload cannot carry speech

- Status: Accepted
- Date: 2026-12-29

## Context

On an upload of about 80 kbps the camera delivers nothing: viewers see 0 to 1 frames per second. It still breaks up the speech beside it, because Chrome keeps resending lost video packets.

Measured with a real Chrome and a shaped link:

- **A stopped layer keeps sending.** After every layer went to `active: false`, Chrome 156 still sent 100 to 300 kbps of resent video for about 10 seconds.
- **An inactive transceiver stops at once.** `producer.pause()` with `zeroRtpOnPause` took video, including resends, to zero within a second.
- **Old reports look like new ones.** Chrome keeps the last `remote-inbound-rtp` row of a stopped layer for as long as the sender exists. We saw rows 112 seconds old with 90% loss. Healthy streams report at least every 1.5 seconds.
- **Old network paths look active.** After an ICE restart Chrome keeps the earlier candidate pairs as `nominated`, with their last round trip. Only `selectedCandidatePairId` on the `transport` row names the path in use.
- **The bandwidth estimate alone cannot tell when the link is back.** With only speech on the link there is little to measure, so the estimate stays near 30 kbps on a link that is open again.
- **Speech can fill the link alone.** A 16 kbps voice sends 50 packets a second, about 59 kbps with headers. Once the queue overflows, Chrome also resends 30 to 80 speech packets a second. A person who talks without a gap can keep an 80 kbps link full this way with no camera at all.

## Decision

`useWeakUplinkCamera` alone decides whether the camera sends, and `producer.paused` is that decision.

- **Pause** when the estimate stays at or below 65 kbps for 2 seconds and speech suffers during that time: Chrome resends 20 or more speech packets a second, or the round trip is 400 ms longer than is normal for this link. While the estimate is low the normal can only fall, so a slowly filling queue never becomes normal.
- **Try again** 5 seconds after every pause. While speech still suffers the trial waits, but never longer than 10 seconds after the pause, so a trial always comes. The camera sends normally during it.
- **End a trial** as soon as speech suffers: 20 or more resends a second, or a round trip 250 ms longer than without the camera.
- **Keep the camera on** after 10 seconds without harm, or sooner when the estimate reaches 90 kbps, more than a 100 kbps link ever gives beside speech. The estimate never outweighs harm. For some seconds after a screen share starts Chrome gives none, and the last one counts. The round trip without the camera is then the link's new normal, so a link that stays slower does not pause the camera again.

The person's own tile, also in the mini view, says "Others can't see you" from the pause until a trial succeeds. Their own picture keeps running behind it.

## Consequences

- Code that writes encodings, such as network profiles, screen share, camera settings and top-layer parking ([ADR 0056](0056-a-camera-parks-its-top-layer-by-bitrate.md)), needs no knowledge of the pause. None of those writes can start an inactive transceiver.
- Media recovery and the camera watchdog already ignore a paused producer. The pause also clears the camera from the streams recovery counts as failing ([ADR 0025](0025-media-recovery-state-records-what-happened.md)).
- The app starts no camera swap or capture restore while the camera is held back, and new camera settings or a video quality from the server wait until it sends again. `updateVideoQuality` and `applyWebcamProducerTopologyReplacement` in `useMeetMedia` enforce this, because a change can already be queued when the pause starts. mediasoup-client runs one operation at a time and holds the queue until the server answers, so a swap on a dying link would delay the next pause.
- The pause outlives a reconnect, also while failed attempts are retried, and ends with the call, so the next room starts without it. A new transport starts without the estimate and counters of the last one.
- A swap that was already waiting for the server when the link failed still delays the first pause.
- A camera producer that anything else creates during a pause is paused at the next check, within a second.
- Muting changes nothing by itself and starts no reconnect. A trial can then succeed, because the link has room without speech. The camera pauses again if the link cannot carry the first words after unmuting.
- A browser that gives no `availableOutgoingBitrate` never pauses.
- The pause ends the camera's share of the harm, not the resent speech. That stops at the first gap in the talk.
- A screen share on such a link breaks up speech by itself, mostly with resent packets. The pause only takes the camera out of it.
- A link that stays under 90 kbps and loses about a third of its packets keeps the camera off, with a trial after every wait.
- During a failed trial the round trip rises for about 3 seconds.
- If Chrome drops queued resends when a layer turns inactive, or measures a link that carries only speech, revisit the pause and the trial.

## Alternatives considered

- **Set every layer to `active: false`:** the resends go on, and each writer of encodings has to know about the pause.
- **Return only when the estimate says there is room:** it does not rise without video, so the camera can stay off for the rest of the call.
- **Compare the round trip with a fixed limit:** a person whose normal round trip is 280 ms or more never gets the camera back.
- **Compare the share of lost speech with the link's normal:** speech that kept breaking up during the pause became the normal, and the camera came back into it.
- **Pack more speech into each packet with `adaptivePtime`:** Chrome 156 accepts it on a running microphone and still sends 50 packets a second.
- **Raise the lowest estimate with `x-google-min-bitrate`, so that a trial starts with a probe:** the estimate fell to 30 kbps all the same.
- **Pause on the estimate alone:** the estimate also stays low for a while after the link recovers, so the camera would pause again.

## Code

- `apps/web/src/app/lib/weak-uplink-camera.ts`: `stepWeakUplinkCamera`, `readUplinkSample`
- `apps/web/src/app/hooks/useWeakUplinkCamera.ts`: `useWeakUplinkCamera`
- `apps/web/src/app/lib/webcam-codec.ts`: `WEBCAM_PAUSE_OPTIONS`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `forgetCameraDelivery`
- `apps/web/src/app/hooks/useAdaptivePublishQuality.ts`: `isCameraHeldBack`
- `apps/web/src/app/hooks/useConnectionQuality.ts`: `RECEIVER_REPORT_MAX_AGE_MS`
- `apps/web/src/app/hooks/useMeetMedia.ts`, `apps/web/src/app/hooks/useMeetPopout.ts`: `isCameraHeldBack`
- `apps/web/src/app/components/HeldBackCameraNotice.tsx`
- `apps/web/test/weak-uplink-camera-hook.test.tsx`, `apps/web/test/webcam-pause.test.ts`
