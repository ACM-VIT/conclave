# 0059. Every network state gives the lowest camera layer its own frame rate

- Status: Accepted
- Date: 2026-12-25

## Context

A web camera sends up to three VP8 layers, normally 180p, 360p and 720p. The app lowers each layer's bitrate and frame-rate limits on a weak network, under CPU strain, or during a screen share. It restores the limits when conditions improve. Chrome can report the restored limits without applying them. In the local call, the 720p layer still sent 5 fps after the app restored its 15 fps limit.

WebRTC applies per-layer frame-rate limits when it rebuilds the encoder. In Chrome 159, `RequiresEncoderReset` rebuilds it for a frame-rate change only when an active layer's new limit differs from the highest limit among the retained layers. If all changed layers land on that highest value, the encoder can keep the old limits.

At smaller capture sizes, Chrome can drop the top layer from the encoder. Its frame-rate limit then stops contributing to the maximum. The regression test covers a 360p capture as well as 720p.

So a raise was lost for a 15 fps camera after any rough patch, a low-quality camera after a poor network, a camera whose only viewer arrives while it is in the fair state, and a frame rate raised in Settings during a call.

## Decision

Give the lowest layer a different limit for each network state. On recovery, its new limit is below the maximum for the retained layers, so Chrome applies all the new limits.

- Its limit differs in every network state: 15 fps when good, 14 in the standard single-viewer standby profile, 13 when fair, 12 when poor and 8 in an emergency.
- When the network is good, the upper layers use a 120 fps ceiling. The capture setting tops out at 60 fps and governs the actual output. The middle layer of a standard camera still has a 30 fps ceiling when the capture is set higher.

The upper layers keep their lower limits in the weak states. Those limits also differ across weak states, so a transition can rebuild the encoder even when the lowest spatial layer has the highest frame-rate limit.

## Consequences

- Two network states must never share a limit for the lowest layer, and no limit above it may be lower than or equal to it when the network is good. The test tries every change from one state to another.
- A VP8 simulcast producer that starts with a low frame-rate ceiling uses sender profile updates. The producer's initial lowest-layer ceiling identifies this case. Raising the SFU transport budget cannot lift sender ceilings, so a camera republished after a swap timeout can otherwise keep its emergency caps on a recovered link.
- The camera's frame-rate setting relies on the capture track for upper layers in good conditions. A browser that ignores the capture constraint can send more frames than requested.
- When Settings go from 30 to 60 fps while Chrome keeps only two layers, the middle one runs at 60 fps instead of 30 until the encoder is next rebuilt.
- VP9 cameras and screen shares use their existing single-encoding limits. Top-layer parking still adjusts only the bitrate.
- If WebRTC starts to rebuild the encoder for every changed limit, or can change a limit without a rebuild, the values are free again.

## Alternatives considered

- **Never lower a frame-rate limit, and rely on bitrate and capture rate:** recovers, but after each step into the fair state the 360p layer fell from 20 to between 9 and 17 fps for about 3 seconds.
- **Fix only the top layer's limit:** recovers at 720p. At 360p Chrome drops that layer and the others stick as before.
- **Move the lowest layer by one frame when Chrome would ignore the raise:** recovers, but the app has to know which limits Chrome last applied, and a repeated write can undo it.
- **Switch the stuck layer off and on:** recovers the sender, but viewers wait about 3 seconds before they can use the layer again ([ADR 0056](0056-a-camera-parks-its-top-layer-by-bitrate.md)).

## Code

- `apps/web/src/app/lib/video-encodings.ts`: `CAPTURE_LIMITED_LAYER_MAX_FRAMERATE`
- `apps/web/src/app/lib/webcam-codec.ts`: `VP8_STABLE_SIMULCAST_PROFILE_CAPS`, `VP8_SINGLE_RECEIVER_STANDBY_CAPS`, `getUpperLayerMaxFramerate`, `getBaseEncodingCaps`
- `apps/web/test/webcam-frame-rate-recovery.test.ts`
