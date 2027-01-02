# 0082. The small call window is one live picture with one line under it

- Status: Proposed
- Date: 2026-12-30

## Context

When a person leaves the app during a call, the phone shows the call in a small window (picture in picture). The two apps chose the person for it in different ways, and the window had these faults, all seen on 2026-12-30:

- On the iPad simulator the picture froze about four seconds after leaving the app. The view that drew it stops when the app is in the background.
- On Android the window faded through the app icon for about a second. It jumped between square and wide with every speaker.
- The name was a pill on top of the video, also on top of a shared screen.
- Nothing showed that I was muted, that a page was being shared, or that my audio was paused by a phone call.
- "You're the only one here" was shown while the call was reconnecting.
- On the iPad the window came only in the first call after the app was started.
- On the way back to the call on the iPad, the picture jumped into the top left third of the shrinking window and the rest was black.

The platforms set the limits:

- An iPhone app gets no touches inside the window and cannot add buttons to it. Mute and hang up are in the system's call controls, through CallKit. Apple asks for `AVPictureInPictureVideoCallViewController`, whose content is drawn by the app, and an `AVSampleBufferDisplayLayer` for the video.
- The iPhone camera keeps running beside other apps only when `isMultitaskingCameraAccessEnabled` is on. An app linked with iOS 18 or later gets that support when it lists `voip` in `UIBackgroundModes`. The same entry decides whether CallKit accepts the call at all: without it every request fails with "Connection is not permitted to issue transaction requests". The app had the entry until 2026-06-26, so since then it has had no system call.
- Android allows a fixed number of buttons, usually three. The shape must lie between 1:2.39 and 2.39:1. The system animates a real picture into the window only when the source rectangle has the same shape as the window. Otherwise it fades through the app icon. From Android 14 the system adds the window's own position on the screen to that rectangle each time the app sends it.

## Decision

**One picture.** The window shows one thing, edge to edge, in this order: a shared browser page that is open on the stage, a shared screen, the person who speaks, the last person who spoke. Alone, it shows my own picture. There is no small view of myself: it would cover the picture, and the system already shows that the camera is on. A game or a video watched together shows the speaking person, because both need touches or a size that the window does not have.

**The speaker does not flicker.** A person takes the window after one second of speech, and keeps it for at least 2.5 seconds. A pause of up to 0.8 seconds between words does not start the count again. The app's own active speaker is not used here, because it holds a person for longer and would add its delay to ours.

**The next picture is ready before the change.** The window keeps the present person while the next picture is being received, and then cuts to it. For a person it waits 1.5 seconds at most. For a shared screen it waits as long as needed, because the first picture of a screen can take seconds and the window would be black. A share is announced before its video exists, so it counts as waiting from the announcement on. While it waits, the window stays with the people: it changes when somebody else speaks or when the shown person leaves. So a share that never gets a picture never takes the window. A window that opens in that time starts with a person too.

**One line.** A solid band of 24 points at the bottom holds everything that is written: who it is in a group, "Maya is presenting", "Shared by Maya", who wants to join, and a crossed microphone when I am muted. A state of the whole call (reconnecting, on hold, audio paused) replaces the rest. In a group and under anything shared, the picture ends above the band, so it covers nothing. In a call of two with the other camera on and my microphone on, there is no band. When the words do not fit, the word "You" goes first. Then the short form is used: "1 waiting" for "Sam wants to join", "Maya" for "Maya is presenting". Only a name may be cut. The crossed microphone always stays. Raised hands and chat messages stay out: they have notifications.

**The shape changes rarely.** A call of two takes the nearest of five shapes to the other person's video. A group is always square, so a new speaker never changes the window. Something shared takes its own shape plus the band. It lies against the top edge, and the band takes what is left.

**A window that is up saves data.** Only the shown person and the next one are received, and in a small window with the middle camera layer instead of the large one. A window pushed to the side of the screen receives nothing. For the first ten seconds nothing changes, so that a short look at another app does not cost everyone's picture on the way back, and the picture does not get coarse while the window opens.

**iPhone.** Video goes to an `AVSampleBufferDisplayLayer` that draws in the background. A shared page is a web view. It moves into the window when the window opens and back to its place when it closes, because a second web view would load and draw the page twice. The window follows the page for as long as the page is open on the stage, not only while it has a picture. When the system ends the process that draws the page, a person takes the window, but the web view stays in the window, unseen, and keeps receiving. It loads again there and takes the window back with its first picture. Back in the hidden call screen it would not be received, so it could never get that picture. Every call builds a new `AVPictureInPictureVideoCallViewController`. AVKit accepts such a controller only once: given to the next `AVPictureInPictureController`, it reports the window as not possible. When a call ends, the window lets go of the call and keeps its last picture and words, because the system still needs a moment to fade it out. The video layer keeps one size and is only scaled. A video layer whose size changes jumps to the new size at once, while the system animates the window around it. A picture that takes over is laid out in the present shape, and that is committed to the screen, before the window gets its new shape. In one commit with the new shape, the system animates the picture from the place it had while it waited, and it flies in too large. This is done only while the window is up. At the start of a call the same code runs while SwiftUI builds the call screen. A commit there makes SwiftUI build the view that the window starts from twice, and then the window never opens. In a grid the window starts from the whole tile and not from a square cut out of it: iOS ignores a small start rectangle and fades the window in over the whole call. `voip` is back in `UIBackgroundModes`, for the camera.

**Android.** The window grows out of the part of the tile that it will show, cut to the shape of the window, and shrinks back into the same place. While the window is up, the app takes the window's position off the rectangle it sends, because the system adds it. The tile stays the same view, so its picture never stops, and the call screen is not laid out for the small size. When the stage behind the window changes, for example because a share starts, the tile in the window keeps the kind of video surface it has and does not fade with the call controls. The other tiles keep the size they have on the stage and lie outside the window ([ADR 0118](0118-an-android-tile-and-its-surface-always-have-the-same-size.md)). The buttons are microphone, camera and leave. The camera button appears only when the app may use the camera and the system has room for it. The close button and the expanded shape of the system are not used: closing the window must not end a call by accident, and a call has no use for a very wide or very tall window.

**No window while waiting to be let in.** There is nobody to show yet. Android has a running notification for it.

## Consequences

- Both phones choose the picture, the words, the shape and what is received with the same Swift code. Only the drawing differs.
- The first picture of a person who was not received takes up to a second. The avatar is shown until then.
- After a long time in the window, the other people come back one by one on return, for the same reason. [ADR 0092](0092-the-way-back-from-the-small-call-window-has-one-stop-and-a-short-camera-pause-shows-nothing.md) asks for them when the return begins, so they are there when the window has closed.
- With `voip` the call is a system call on iPhone again: it is in the system's call list and controls, a phone call puts it on hold, and iOS switches the audio on through CallKit. That path did not run for half a year and the simulator cannot run it, so sound in both directions must be tried on a real iPhone before a release. Without the entry the window works, but the camera stops when the person leaves the app.
- An iOS simulator makes no system calls. The system opens Apple's call screen for a call that is not connected after about a second. A simulator has no such screen, so it ends the call instead, which threw people out of the waiting room. The simulator therefore keeps the sound path without CallKit.
- When a phone call takes the audio on Android, the window says "Audio paused". On an iPhone CallKit puts the call on hold, and the window says "On hold".
- The page inside the web view tells the app its size (`shown`), so the window can take the shape of the page.
- The iPhone simulator has no picture in picture. The iPad simulator has it, but no camera beside other apps. Both need a real phone: that the camera keeps running, that a shared page keeps updating, and how the window starts from the tile.

## Alternatives considered

- **A grid of several people:** faces are too small to read in a window that is a third of the screen wide, and every tile costs a stream.
- **My own view in a corner:** covers the picture, and helps little next to the system's camera sign.
- **The shape of the present speaker in a group:** the window would jump whenever people with a phone and a laptop talk in turns.
- **A cross-fade between speakers:** two pictures for the same moment, and more drawing in the background. A cut to a live picture reads as calm as in a film.
- **Pausing the others at once:** saves ten seconds of data, but every short look at another app then ends with a second of avatars.
- **Showing the game or the video:** both need the touches that iOS does not pass on.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/PipTargetPolicy.swift`: `PipTargetPolicy`; `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/PipWindowPresenter.swift`: `PipWindowPresenter`
- `apps/conclave-skip/Sources/Conclave/Core/Call/PipSpeakerPolicy.swift`; `apps/conclave-skip/Sources/Conclave/Core/Call/PipShapePolicy.swift`; `apps/conclave-skip/Sources/Conclave/Core/Call/PipParamsPolicy.swift`: `PipContentPolicy`, `PipStageLayoutPolicy`
- iPhone: `apps/conclave-skip/Sources/Conclave/Core/Call/VideoCallPictureInPicture+iOS.swift`, `PipPictureLane+iOS.swift`, `PipWindowOverlay+iOS.swift`, `CallKitManager.swift` next to it; `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/PipAnchor+iOS.swift`; `apps/conclave-skip/Darwin/Info.plist`
- Android: `apps/conclave-skip/Sources/Conclave/Skip/PipManager.kt`, `PipContent.kt` next to it; `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/StageCanvas.kt`
- `apps/conclave-skip/Tests/ConclaveTests/PipWindowTests.swift`
