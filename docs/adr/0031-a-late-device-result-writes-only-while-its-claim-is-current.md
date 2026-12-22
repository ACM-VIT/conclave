# 0031. A late device result writes only while its claim is current

- Status: Accepted
- Date: 2026-12-23

## Context

ADR 0026 gave the microphone and the camera one owner in a call: a reducer that holds `{chosen, request, capturing}` for each device and gives every newer choice a new request number. The camera and microphone buttons claim a request number, wait for the browser or the SFU, and write only while that number is still the newest.

Several operations did not follow that rule. They waited, then wrote what they had wanted when they started:

- a reconnect whose microphone request failed muted a microphone that had been unmuted meanwhile;
- a microphone recovery that found no microphone did the same;
- a refused unmute closed the producer that a newer unmute was using;
- the join's camera publish, finishing late, turned off a camera that had been turned back on;
- a join refused entry because a camera it had needed at the start was missing, although the person had turned that camera off;
- Retry for both devices turned on a camera that had been turned off while it waited for the microphone.

A second fault gave the same result. During a reconnect the SFU has no room for this tab yet, so it refuses a send transport. Turning the camera on in that window failed on the transport, was reported as a camera fault and turned the camera off.

## Decision

An operation takes a claim on a device before it waits. After every wait it writes that device's choice, error or permission state only while the claim is current. `deviceClaims` in `lib/device-claim.ts` is the only place that takes, checks and settles claims, over the reducer from ADR 0026.

1. A claim is the device, its request number and the capture generation. Any newer press, capture, handoff or release makes it stale. An operation that records its own result settles the claim, which does not make a new request.
2. `claimIdleDevice` is for work that nobody pressed for: the join, the reconnect and the device retry. If a press is already opening the device, the claim is never current and that work leaves the device alone.
3. A failure settles its own claim. It never makes a new choice, because a new choice would look like a newer press.
4. Tracks follow a different rule, `fillEmptySlots`: a live track in the call's stream stays, and a returned track only fills a kind that has none. The rest are stopped.
5. A camera that opens while the call has no way to send is kept, stays on, and is published by camera recovery after the rejoin. A send transport request that fails after its connection was replaced is asked again on the new one. Only a fault of the camera itself turns it off.
6. A rejoin does not wait for camera work it will not use. If the camera is off, or a press is already opening it, the join finishes and that press publishes the camera. If the join finds a camera chosen but never asked for, because a device switch held it and then failed, camera recovery opens it.

## Consequences

- The last press wins whichever request finishes last. A test can state it for any order: each device ends as its last press left it.
- Muting during a reconnect keeps the microphone the reconnect just opened, paused. The choice and the track have separate rules, so the microphone is not closed and asked for again.
- A camera turned on during a reconnect shows as on before anyone else can see it. Others see it once the call has rejoined.
- New code that waits and then writes device state has to take a claim. Nothing stops it from calling `setIsMuted` or `setIsCameraOff` directly. The seeded model finds this only for the operations it runs.
- Events from the room, such as a host turning a camera off, are newer facts and not late results. They write without a claim, and they make older claims stale.
- Revisit if another operation needs to outlive a newer press on purpose.

## Alternatives considered

- **Check `chosen` alone after each wait:** rejected. Off and on again leaves `chosen` as it was, and that is the case that failed.
- **A separate claim for requests outside the button handlers:** rejected. It would be a second owner beside the reducer's request number, and the two could disagree.
- **Drop every track whose claim is stale:** rejected. It closes a working microphone on mute and prompts for it again on the next unmute.
- **Block the buttons until the reconnect ends:** rejected. A press made just before the connection drops is already in flight, and background reconnects and transport rebuilds show no overlay.

## Code

- `apps/web/src/app/lib/device-claim.ts`: `deviceClaims`, `claimDevice`, `claimIdleDevice`, `claimIsCurrent`, `claimHolds`, `settleClaim`
- `apps/web/src/app/lib/device-intent.ts`: the reducer and its request numbers
- `apps/web/src/app/lib/media-acquisition.ts`: `fillEmptySlots`
- `apps/web/src/app/lib/media-retry.ts`: `retryFailedMediaDevices`
- `apps/web/src/app/hooks/useMeetMedia.ts`: `requestMediaPermissions`, `confirmAudioProducerUnmuted`, `toggleCamera`, `isSendPathDown`, `publishOnceRejoined`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `claimRequiredJoinMedia`, `ensureLiveLocalMediaForJoin`, `produce`
- `apps/web/src/app/meets-client.tsx`: `handleRetryMedia`
- `apps/web/test/in-call-device-intent.test.tsx`: "ADR 0031: a result that arrives after a newer press" and the seeded model with presses during a reconnect
- `apps/web/test/device-claim.test.ts`
