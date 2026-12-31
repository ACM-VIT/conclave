# 0092. The way back from the small call window has one stop, and a short camera pause shows nothing

- Status: Proposed
- Date: 2026-12-31

## Context

On build 66 the owner left a call on an iPhone 11 with iOS 27.3, came back through the small window (picture in picture, [ADR 0082](0082-the-small-call-window-is-one-live-picture-with-one-line-under-it.md)), and left again. The second time no window came. The camera "paused" on the way out and back and it looked rough. The way from the window back to the call was not smooth.

An iPhone simulator has no small window, so this was measured on an iPad simulator with iOS 27.0 in a call with three bots, from the system log of AVKit and SpringBoard and from a screen recording:

- **A tap on the window is stopped by the system, in two stages.** It brings the app to the front first and asks `restoreUserInterfaceForPictureInPictureStop` after that (34 ms later in the log). The app expected the opposite order. It called `stopPictureInPicture()` as soon as it became active, so every return through the window sent a second stop into the system's own.
- **A return by the app icon is not stopped by the system.** The window stays up until the app stops it.
- **The system decides about a new window when the leave begins.** SpringBoard asks "could this app start picture in picture upon backgrounding?" at the start of the swipe home. While a window is still flying back the answer is no. A leave in that time (about a second on the loaded simulator) gets no window. The app is in the background about 35 ms after it stops being active, and `startPictureInPicture()` fails outside the foreground, so nothing can be started later.
- **A stop that takes too long costs the next window.** SpringBoard cancels a two-stage stop that is not finished two seconds after it began, and three seconds later it gives up on the app: it logs "Invalidate for failure to start stop or cancel" and frees its record of the app's window. An own stop that is not finished after about five seconds ends the same way. AVKit still reports the window as possible. The next leave gets no window. The record comes back by itself the next time the app becomes active. This happened three times in the logs, once on the unchanged build, each time while the app's main thread stood still for seconds. In two of the three the cause was the simulator's fake camera, which reads its clip on the main thread. With a debug switch that holds the main thread for 5.5 seconds when a stop begins, it happens every time. Stops of up to three seconds never lost the record.
- **On the way back, the people who were not in the window stayed paused until the window had closed.** The stage reports who is on screen. While the window is up that report names only the person in the window, and it was still used for about a quarter of a second after the window had closed. A tile whose stream was paused also keeps its avatar until the check of picture health sees that the stream runs again, and that check comes only every two seconds. After half a minute in the window, two of three tiles were avatars for two seconds and more after the return.
- **The camera sign was instant.** When iOS interrupts the capture session, the own tile turned into an avatar with "Camera paused" in the same frame and back again when the interruption ended. The other people were told nothing and saw a frozen picture.

Apple's documents say: the camera keeps running beside other apps only while the window is up, and is interrupted when the window is pushed to the side or when there is no window. An interruption in the background keeps the start request, so the session starts again by itself with `AVCaptureSession.interruptionEndedNotification`. The window gets no touches, so an app cannot put buttons into it.

## Decision

**One stop for one return.** When the app becomes active while the window is up, it tells the call that the person is back and waits 200 ms. If the system asks for the restore or begins to stop the window in that time, the app sends no stop. If nothing came (the app icon), the app stops the window itself, once. A leave inside the 200 ms cancels the stop, so the window that is up stays.

**The call is whole again when the return begins.** From the moment the system or the scene says that the person is coming back, the app receives everybody on the stage again, and not only when the window has closed. A report of who is on screen that was made for the window is never used for the call: until the stage has reported again, everybody in the layout counts as on screen. As soon as that request has gone out, the app runs the check of picture health once and does not wait for the next round, so a tile shows its picture when its stream is back. A leave before the window has closed goes back to the window's one picture.

**A slow stop gets a new controller.** When more than 2.5 seconds pass between the first sign of a stop and its end, and the app is in front, the app lets go of its `AVPictureInPictureController` and builds a new one, as it does for a new call. A new controller makes a new record at SpringBoard, so the next leave has a window. In the background nothing is built: the record comes back when the app becomes active.

**A camera pause shows nothing for one second.** For the first second of an interruption the own tile keeps its last picture, the other people keep theirs, and nothing is written. After one second the own tile shows "Camera paused" and the app pauses the camera producer, so the other people see the same as for a camera that is off, instead of a picture that is frozen. When the interruption ends, both are taken back at once. The producer is the same one: nothing is published again. No repair touches the video during the pause, whether it runs on the timer, after a network change or after a lost producer, or it would tell the others that the camera is on. A rejoin during the pause says it again for its new producer, and the end of the pause publishes the camera when no producer is left. Neither message waits for the server's answer to the one before: the socket keeps their order.

**The session starts itself.** The app does not stop the capture session for an interruption, so iOS starts it again. One second after the end of an interruption the app checks that the session runs, and starts it only when it does not.

**The switch for the camera beside other apps is set inside a configuration.** `isMultitaskingCameraAccessEnabled` is set between `beginConfiguration()` and `commitConfiguration()`, before the session first runs, as in Apple's sample.

**What happens is written down.** The diagnostics store gets a short code, without any text from the call, for: controller built, window possible or not, started, failed to start (with the error's domain and number), restore asked, own stop sent, stopping, stopped, a slow stop, pushed to the side, a leave while the window flew back, and a call that was in the background for two seconds without a window, with what was missing. For the camera: whether the switch for the camera beside other apps is on, refused or unsupported, each interruption with its reason, whether the pause was shown, how long it lasted in four steps, and a forced restart.

## Consequences

- A return by the app icon keeps the window on top of the call for 200 ms longer than before.
- A leave while the window flies back still gets no window. The app counts it (`pip.return.leftDuring`). Nothing an app may do brings a window in that case.
- A phone whose main thread stands still for seconds on the way back loses one window if the person leaves before the new controller is ready. The freeze itself is the fault to remove.
- A second debug switch (`CONCLAVE_FAKE_SLOW_WINDOW_STOP`) holds the main thread for 5.5 seconds when a stop begins, so the lost record can be made on a simulator at will.
- The simulator's fake camera with a clip (`CONCLAVE_FAKE_CAMERA_CLIP`) holds the main thread while it reads the clip, for seconds on a loaded machine. Runs that measure the window's timing use the fake camera without a clip.
- The other people see a frozen picture for at most a second, and then an avatar, when my camera is interrupted for longer. Before, the picture stayed frozen for the whole time.
- The simulator has no camera beside other apps and no interruptions. A debug switch (`CONCLAVE_FAKE_CAMERA_STOPS_IN_BACKGROUND`) makes the simulator's fake camera post the same two notices as iOS, so the pause can be seen there. That the real camera keeps running in the window, and what iOS does to it on the way out, needs a real iPhone.
- The tests use a stand-in for the system that follows the order seen in the log: active before the restore request for a tap on the window, no stop by the system for the app icon, no new window while one is flying back.

## Alternatives considered

- **Never stopping the window from the app:** a return by the app icon would leave the window on top of the call.
- **Stopping at once, as before:** two stops for one return through the window.
- **A new controller after every window:** the same controller opened the window every time unless a stop was slow, and Apple's sample keeps one for the call.
- **Starting the window by hand when a leave came during the fly-back:** the app is already in the background when the old window has closed, and a start from there is refused.
- **Showing "Camera paused" at once but softer:** a sign that comes and goes within a second is noise in any form.
- **Buttons for mute, camera and hang up in the window:** not possible, see above. The system's own call controls (CallKit) carry mute and hang up. A Live Activity could carry buttons on the lock screen and in the Dynamic Island. It is not built.

## Code

- `apps/conclave-skip/Sources/Conclave/Core/Call/PipLifetimePolicy.swift`: `PipLifetimeMachine.sceneChanged`, `ownStopDue`, `slowStopMillis`, `PipFailurePolicy`, `PipMissedStartPolicy`
- `apps/conclave-skip/Sources/Conclave/Core/Call/VideoCallPictureInPicture+iOS.swift`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/LocalCameraFacing.swift`: `LocalCameraPause`, `CameraBackgroundAccess`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `beginPipReturn`, `remoteVisibleConsumerUserIds`, `applyRemoteConsumerBandwidthPolicy`, `followCallCameraInterruption`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/WebRTCClient.swift`: `setLocalVideoHeldByInterruption`, `restartCameraCaptureIfStopped`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/SyntheticCameraCapturer.swift`
- `apps/conclave-skip/Tests/ConclaveTests/PipReturnTests.swift`; `apps/conclave-skip/Tests/ConclaveTests/PipWindowTests.swift`: `comingBackReceivesEveryoneBeforeTheWindowHasClosed`
