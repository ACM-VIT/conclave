# 0106. A background never gives way to the bare camera

- Status: Accepted
- Date: 2027-01-02

## Context

A background needs a moment before its first picture: the browser loads the model and cuts the person out. The call did not wait for it. It sent the camera as it was and swapped the track later. Most other paths did the same when the processed track was late or refused: a join, a rejoin, turning the camera on, another camera, a quality change, a recovery.

So people who had blur on showed the room behind them for the first second of a call, or for the whole call when the effects did not load. Rejoin made it easy to see, because it joins at once.

Hiding a room is a promise ([ADR 0085](0085-a-background-that-is-gone-becomes-blur.md)).

## Decision

While a background is on, only the processed track is sent. `getVideoPublishTrack` answers with that track or with nothing, and no path falls back to the camera's own track.

- **The join does not wait.** The person is in the call at once with the camera on. The camera is published when the first processed picture is there.
- **The own tile says it.** After a second without a processed track it shows "Others can't see you", the same notice as for an upload that is too weak ([ADR 0038](0038-the-camera-pauses-when-the-upload-cannot-carry-speech.md)).
- **When the effects fail** the camera turns off and a notice says why. "Try again" turns it on again.
- **Filters, lighting and framing still fall back to the camera.** They change how somebody looks and hide nothing.

A camera that is already being sent keeps going while a background somebody just picked is loading. The others saw that room a moment ago.

## Consequences

- With a background on, others see the picture a little later than before.
- A device that cannot run a background shows no picture until the person turns the background off.

## Alternatives considered

- **Hold the join until the background is ready:** the person waits for a picture when the voice could already be in the call.
- **Send a black or frozen picture meanwhile:** it looks like a broken camera, and the avatar already stands for no picture.

## Code

- `apps/web/src/app/meets-client.tsx`: `hidesRoom`, `isAwaitingBackground`, `getVideoPublishTrack`
- `apps/web/src/app/hooks/useAwaitedBackground.ts`: `useAwaitedBackground`
- `apps/web/src/app/hooks/useMeetMedia.ts`, `apps/web/src/app/hooks/useMeetSocket.ts`: `hidesRoomRef`
- `apps/web/test/in-call-device-intent.test.tsx`: the seeded model "with a background on: the bare camera is never sent"
