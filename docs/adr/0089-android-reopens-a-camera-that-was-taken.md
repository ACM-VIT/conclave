# 0089. Android reopens a camera that was taken

- Status: Accepted
- Date: 2026-12-31

## Context

Android gives a camera to one client at a time. When another client with a higher priority opens it, the call gets `onCameraDisconnected` and libwebrtc stops the capture for good. Nothing in the call started it again: the tile said "Camera paused" until the person turned the camera off and on.

The other client was sometimes our own lobby. The lobby preview uses CameraX and the call uses libwebrtc, and the call asks for the camera while the lobby is still on screen. Two parts of the hand-over were open:

- **A preview that is still starting.** CameraX needs a moment to start, on a phone with a broken camera list up to six seconds. In that time nothing is bound, so there was nothing to unbind and the release did nothing. The preview then bound its camera in the running call and took it. Seen on an emulator on 2026-12-31: the call opened the camera at 10:43:05.9, the lobby took it at 10:43:07.3 and closed it at 10:43:09.6.
- **A camera that is still opening.** CameraX 1.7 does not cancel an open when the preview is unbound. The device opens, is held for about a second and closes. `cameraState` already says `CLOSED` in that time, so it cannot be used to wait.

The system's availability signal has two traps. A camera can be reported as free for a moment while it changes hands. And another app can hold the rear camera, which blocks the front camera on many phones while the front camera is reported as free.

## Decision

**The lobby lets go before the call opens.** A release also ends a preview that is still starting, so it never binds. When a bound camera is still opening, the call waits for the real device callback, for five seconds at most, and then for the usual settle time.

**A paused camera comes back by itself.** After a disconnect or an error, while the camera is meant to be on, the call pauses, waits until every camera of the phone is free, and opens a new capturer on the same video source, track and producer. The others see the same video continue. The pauses are 1, 2, 4, 8 and 8 seconds. After five tries the tile stays "Camera paused".

**Waiting is not a try.** While another app keeps the camera, the call only listens. It opens nothing, however long that takes.

**The count starts again** when a picture lasted ten seconds, when the person comes back to the app, turns the camera on, or flips it. A flip while the camera is paused decides which camera returns.

**A person who comes back does not wait for the other cameras.** Some phones list a camera that is never free, such as the covered one of a folding phone. Coming back to the app, or turning the camera on, ends the wait for every camera: the call opens the wanted camera when that one is free within five seconds, and otherwise waits for all of them again. A flip does not, because the other app may still be in use.

**Off means off.** Camera off, hold, leaving, a closed send transport and a new capture cancel the return. It uses the same capture claim as every other camera start, so an old attempt cannot open a camera for a newer state.

## Consequences

- The other side needs nothing new: the producer never closes.
- A person whose lobby camera never opens waits five seconds longer for the call camera, once.
- On a phone that lets two apps use two cameras at once, the call waits although it could open, until the person comes back to the app.
- When the lobby camera is in use by another app, CameraX keeps retrying for up to ten seconds after the unbind. If it wins the camera after our five seconds, the call loses it for about a second and then takes it back through the same return.
- Android does not let an app open the camera in the background without its foreground service. The call has one, so the return also works in the small call window.

## Alternatives considered

- **Restart the same capturer:** libwebrtc can still think that its last session is opening, and then `stopCapture` blocks the caller. A new capturer has no such past.
- **Retry on a timer only:** every try takes the camera service's time and can fail for as long as the other app runs, and the picture comes back late.
- **Restart from the poll that checks the call:** it runs for every reason, so a limit on tries would mean nothing.
- **Shut CameraX down at the hand-over:** `shutdownAsync` is a test function, and the next lobby would pay for the start again.
- **Close the producer and publish again:** the others would see the tile rebuild, and the server would have more to do for a pause of a few seconds.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `bringCameraBack`, `reopenCamera`, `retryPausedCamera`
- `apps/conclave-skip/Sources/Conclave/Skip/CameraReturnBudget.kt`: `CameraReturnBudget`
- `apps/conclave-skip/Sources/Conclave/Skip/CameraAvailability.kt`: `awaitAllFree`
- `apps/conclave-skip/Sources/Conclave/Skip/PreviewCameraOpens.kt`: `PreviewCameraOpens`
- `apps/conclave-skip/Sources/Conclave/Skip/LocalPreviewController.kt`: `handleRelease`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/LocalVideoTeardownTests.kt`; `apps/conclave-skip/Tests/ConclaveTests/Skip/CameraAvailabilityTests.kt`
