# 0117. Nobody believes they are seen when they are not

- Status: Accepted
- Date: 2027-01-02

## Context

A camera can stop giving pictures during a call: its driver hangs, another app takes it, a virtual camera closes, a laptop wakes up. The person kept seeing their last picture and everyone else saw a black tile or an avatar. Nobody was told. In one call of 30 minutes this lasted 29 (2027-01 user sweep, finding `live-site` 2).

- **The sender's statistics blame the upload.** Chrome keeps the last `qualityLimitationReason` when the source stops. Our stall check read "bandwidth" as an encoder that is throttled, and left it alone.
- **A hanging camera says nothing.** With Chrome's capture process frozen, the track stays `live` and not `muted`, no event comes, and `video.currentTime` goes on. Only the frame counts stand still: `track.stats`, and `frames` of the `media-source` report.
- **Firefox hides it.** Its sender repeats the last picture about once a second, so the sender's counts go on rising.
- **Only Chrome counts a camera's frames on the track.** Firefox, Safari and a canvas track in Chrome have no `track.stats`. `requestVideoFrameCallback` on a hidden video counts there, but only while the page is drawn.
- **An old track keeps a dead capture alive.** Chrome gives a second `getUserMedia` for the same camera the capture that is already open. All its tracks have to stop first.
- **A hanging driver lets the open wait.** Chrome gives up after ten seconds with `AbortError`. If the driver returns before that, the same open succeeds.

## Decision

1. **The camera itself is asked, every half second.** `countCameraFrames` counts the frames of the raw camera track, before any background effect or mirror, with `track.stats` where the browser has it and on a hidden video elsewhere.
2. **"Cannot tell" is never "stopped".** That is the answer while the app has disabled the track, while the page is not drawn, and until the hidden video has counted one picture in this page. A gap of three seconds between two checks, as after sleep, starts the clock again. A phone browser in the background is not looked at.
3. **Five seconds without a frame is a stop.** A camera that ended is one at once. The camera is let go with every copy a background effect made of it, and its producer is closed: a camera that gives no pictures is not published, and the others see an avatar instead of a black tile.
4. **One owner opens it again.** `createCameraWatch` tries at once and then after 2, 5, 10, 20 and 40 seconds. It asks for the same camera. If that one is gone and another is there, the usual rule for a missing device takes the other. A camera that opened gets five seconds to prove itself. After six tries it opens nothing more and only listens on the last camera it opened. Nothing else in the app opens a camera that is missing. Camera recovery publishes one that is there. A change of quality or an effect is remembered until the camera is back. A reconnect joins with the camera it has, and the watch opens a missing one once the call is joined.
5. **The count starts again** after ten good seconds or when the person asks. When they come back to the page, or a device is plugged in or out, it tries once more. Leaving the page opens nothing.
6. **An open has no time limit of ours and does not hold the camera queue.** The person can choose another camera while the old driver still hangs. Whatever arrives late is stopped, and a refusal that arrives late changes nothing.
7. **A reopened camera is used after its first picture.** Where nobody can count, as in a hidden tab in Firefox and Safari, it is used after a second unless the browser calls it muted. It then goes through the usual recovery, so the rules for backgrounds hold for it too.
8. **The person is told in two steps.** Their own tile and the mini view say "Others can't see you" from the stop on and no longer show the old picture. Five seconds later a notice says "No picture from your camera", with "Change" when there is another camera and "Try again" when there is none. Closing it counts until pictures are back. While it is stopped, the settings and the effects panel say the same, and "Try again" there opens the camera of the call. They do not open a preview that only its owner sees, also not while the line is down.
9. **The camera stays on when there is none to open,** so that plugging one in is enough. Only a refused permission turns it off. A camera that ends while the call reconnects stays on too.
10. **The sender check asks the source too.** An encoder counts as throttled only while what it is given still moves. An output of a background effect that got stuck is sent anew, also when the last reason was "bandwidth" or the browser calls that output muted. Only a muted camera is left to the watch. Screen shares keep the old rule, because a still window gives no frames.

## Consequences

- A camera that flickers for less than five seconds changes nothing.
- A camera that gives a picture less often than every five seconds counts as stopped.
- In Firefox and Safari a camera that is dead from the first moment of the page cannot be told from a browser that does not count, and is not reported.
- A camera lost during a reconnect comes back about a second after the call does, not together with it.
- A camera paused in Safari's own address bar is opened again after five seconds, as before.
- A camera that returns between two tries is seen at the next one, at worst 40 seconds later. After the last try it takes a click, a look at another window and back, or a change of devices, unless the camera left open gives pictures by itself.
- Safari and Firefox get a hidden video for the camera. It decodes nothing.
- An encoder that is given pictures and sends none because of a weak upload is still [ADR 0038](0038-the-camera-pauses-when-the-upload-cannot-carry-speech.md)'s matter.

## Alternatives considered

- **Trust `mute` and `ended`:** rejected. A hanging driver raises neither.
- **Read the sender's statistics only:** rejected. They say nothing about a camera behind a background effect, and Firefox's go on rising.
- **Compare the pictures:** rejected. A still scene looks the same as a dead camera.
- **Keep the old track as well, in case it wakes up:** rejected. It keeps the dead capture open, and every new open gets that one.
- **Turn the camera off:** rejected. The person would have to notice and click, and the camera would not return by itself.
- **Try for ever:** rejected. Every open can light the camera, take it from another app or ask for permission.

## Code

- `apps/web/src/app/lib/camera-frames.ts`: `countCameraFrames`
- `apps/web/src/app/lib/camera-watch.ts`: `createCameraWatch`
- `apps/web/src/app/hooks/useStoppedCamera.ts`
- `apps/web/src/app/hooks/useMeetMedia.ts`: `stoppedCamera`, `isCameraEncoderThrottled`
- `apps/web/src/app/components/HeldBackCameraNotice.tsx`
- `apps/web/test/camera-watch.test.ts`, `apps/web/test/camera-frames.test.ts`, `apps/web/test/in-call-stopped-camera.test.tsx`
