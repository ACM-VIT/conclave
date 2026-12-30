# 0056. A camera parks its top layer by bitrate, on a lease from the server

- Status: Accepted
- Date: 2026-12-25

## Context

A web camera sends three VP8 layers: 180p, 360p and 720p. In a grid no viewer asks for 720p, yet the sender still encodes and uploads it. Only the server knows what every viewer asked for.

Two facts limit how a sender may save that work:

- **A stopped layer comes back slowly.** mediasoup drops a layer that stops sending and needs a fresh sender report before it can switch a viewer to it again. In 24 tries, a pinned tile took about 3 seconds at the median to reach 720p, against 0.07 seconds when the layer never stopped.
- **Chrome can ignore a raised frame-rate limit.** After `maxFramerate` on the top layer alone went from 30 to 5 and back to 30, the layer stayed at 5 fps until it was switched off and on. [ADR 0059](0059-every-network-state-gives-the-lowest-camera-layer-its-own-frame-rate.md) has the exact rule.

## Decision

The server tells a camera's owner when nobody has wanted the top layer for 10 seconds, and at once when somebody does. The owner then lowers only that layer's `maxBitrate`, to 200 kbps, and never touches `active` or `maxFramerate`. Chrome drops frames by itself at that bitrate, so the layer stays alive at a few frames per second.

"Unwanted" is a lease of 25 seconds that the server renews every 10. A sender that hears nothing sends the full layer.

## Consequences

- A lost message, a reconnect, a replaced camera or a server handover all end with every layer at its normal limit.
- A viewer that never states a preference counts as wanting the top layer, so older clients and webinar viewers keep it on.
- The limit that network or quality code picks while the layer is parked is remembered and applied afterwards. Parking never raises a limit and never turns a layer on.
- A tile that someone enlarges shows a rougher picture for a moment while the bitrate climbs back.
- Only VP8 cameras with three layers take part.
- If mediasoup or Chrome changes either fact above, measure again: turning the layer off saves more.

## Alternatives considered

- **Turn the layer off:** saves the most, but a pinned tile stays soft for seconds.
- **Lower the frame rate as well:** Chrome does not give the frame rate back when only the top layer changes.
- **Let the sender decide from its own view of the room:** it cannot see what other people have enlarged.
- **Tell the sender once, with no lease:** one lost message would leave a camera soft for the rest of the call.

## Code

- `packages/meeting-core/src/webcam-top-layer-demand.ts`: `webcamTopLayerDemandSchema`
- `packages/sfu/server/webcamTopLayerDemand.ts`: `WebcamTopLayerDemandTracker`, `consumerWantsLayer`
- `packages/sfu/config/classes/Room.ts`: `isWebcamTopLayerWanted`
- `apps/web/src/app/lib/webcam-top-layer-parking.ts`: `followWebcamTopLayerDemand`
- `apps/web/src/app/lib/webcam-codec.ts`: `setWebcamTopLayerParked`
- `packages/sfu/test/webcam-top-layer-demand.test.ts`, `apps/web/test/webcam-top-layer-parking.test.ts`
