# 0106. A background never gives way to the bare camera

- Status: Accepted
- Date: 2027-01-02

## Context

A background needs a moment before its first picture: the browser loads the model and cuts the person out. The call did not wait for it. It sent the camera as it was and swapped the track later. Most other paths did the same when the processed track was late or refused: a join, a rejoin, turning the camera on, another camera, a quality change, a recovery.

So people who had blur on showed the room behind them for the first second of a call, or for the whole call when the effects did not load. Rejoin made it easy to see, because it joins at once.

The processed track could show the room too. An uploaded picture is stored by id and read from the browser a moment later, and the effects took "no picture yet" for "no background". A picture that failed to load held the person back for good without a word, and was asked for again on every frame. And when the person was not cut out within five seconds, the effects drew the room as it is.

Hiding a room is a promise ([ADR 0085](0085-a-background-that-is-gone-becomes-blur.md)).

## Decision

While a background is on, only the processed track is sent. `getVideoPublishTrack` answers with that track or with nothing, and no path falls back to the camera's own track.

- **The join does not wait.** The person is in the call at once with the camera on. The camera is published when the first processed picture is there.
- **The own tile says it.** After a second without a processed track it shows "Others can't see you", the same notice as for an upload that is too weak ([ADR 0038](0038-the-camera-pauses-when-the-upload-cannot-carry-speech.md)).
- **A picture that is not there runs as strong blur.** That is an upload that is not read yet, a picture that failed to load, and one that takes longer than five seconds. `useEffectsToRun` decides it in one place, for the call and the join card. The chosen picture stays chosen and replaces the blur when it is there. A failed picture or read is asked for again after 2, 4, 8 seconds and so on, up to a minute.
- **Until the person is cut out, the whole picture is blurred.** The effects never draw the room itself while a background is on.
- **An output is ready only while the effects draw the live camera into it.** When somebody changes the camera, the others keep the last picture until the new one is there. That last picture does not count as ready, so a new camera whose effects fail is noticed.
- **When the effects fail** the camera turns off and a notice says why. "Try again" turns it on again.
- **Filters, lighting and framing still fall back to the camera.** They change how somebody looks and hide nothing.

A camera that is already being sent keeps going while a background somebody just picked is loading. The others saw that room a moment ago. After five seconds without a background it is blurred.

## Consequences

- With a background on, others see the picture a little later than before.
- Somebody whose picture is slow or broken is seen with blur first.
- A device that cannot run a background shows no picture until the person turns the background off.

## Alternatives considered

- **Hold the join until the background is ready:** the person waits for a picture when the voice could already be in the call.
- **Send a black or frozen picture meanwhile:** it looks like a broken camera, and the avatar already stands for no picture.

- **Turn the camera off when a picture fails:** blur hides the room just as well, and the person stays in the conversation.

## Code

- `apps/web/src/app/meets-client.tsx`: `hidesRoom`, `isAwaitingBackground`, `getVideoPublishTrack`
- `apps/web/src/app/hooks/useAwaitedBackground.ts`: `useAwaitedBackground`
- `apps/web/src/app/hooks/useEffectsToRun.ts`: `useEffectsToRun`
- `apps/web/src/app/lib/background-pictures.ts`: `isBackgroundPictureMissing`, `loadBackgroundPicture`
- `apps/web/src/app/lib/keep-trying.ts`: `keepTrying`
- `apps/web/test/video-effects-loop.test.tsx`
- `apps/web/src/app/hooks/useMeetMedia.ts`, `apps/web/src/app/hooks/useMeetSocket.ts`: `hidesRoomRef`
- `apps/web/test/in-call-device-intent.test.tsx`: the seeded model "with a background on: the bare camera is never sent"
