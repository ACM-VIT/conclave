# 0113. An Android call outlasts what the system takes away

- Status: Accepted
- Date: 2027-01-02

## Context

A tester lost calls on Android in three ways (2027-01 user sweep, findings android 1 to 3).

- **Crash on the way back.** When the connection returned with the chat open, the app died inside `VideoTrack.removeSink`. A rejoin closes the receive transport on its media thread, and the media library frees every consumer's track with it. The stage, the small window over the chat and the first-frame watcher take their sinks off on the main thread, a frame later. The Java `VideoTrack` keeps the pointer to the freed native track, and a native abort cannot be caught.
- **A call that was gone stayed announced.** The call service was `START_STICKY`. After the process died, Android started it again with a null intent and no call, and nothing ended it.
- **"You're offline" on working Wi-Fi.** Android blocks the network of an app in the background. `ConnectivityManager.activeNetwork` is then null, and our monitor asked for it in every callback. When the block ended, Android called only `onBlockedStatusChanged`, which we did not take. The documentation also warns against asking inside a callback, because the answer can be old or null.

## Decision

1. **`VideoTrackLedger` owns the life of every video track.** Sinks go on and come off only through it, under one lock per track. Who is about to close a consumer or a transport calls `end` first. That takes every sink off while the native track still lives, and marks the track as over. A later `detach` or `attach` does nothing. When the library closed a transport by itself, the track is already gone, so `recordClosed` marks it without a native call.
2. **The call service is `START_NOT_STICKY`.** A call lives in the process and cannot come back without it. A service that is started without a call ends itself and takes its notification away. `START_NOT_STICKY` does not cover a start that was still queued or unfinished when the process died: Android hands it to the next process. The app must answer it with `startForeground`, or Android kills the app, so the service shows an empty notification as media playback and takes it away at once. One rule at the end of `onStartCommand` ends the service: when no call runs, it stops the start it was just handed, by its id. Leaving a call while sharing the screen queues a stop and a stop of the share, and the next call can already wait behind both. Android ignores a stop that names an older start, so the next call keeps its service. Only swiping the app away stops the service whatever is queued.
3. **The network monitor believes what Android delivers.** One callback object keeps the network, its capabilities and the blocked state from its own arguments, and reports when all three are known. Android 9 has no blocked state, so there two are enough. Each time the app comes to the front the callback is registered again, which makes Android send the present state. Answers for an older registration are dropped. Nothing is reported before Android answers, because `activeNetwork` does not say whether a network is blocked. Two cases have no answer and are read once: there is no active network, or Android refused the callback. A missing network read on a return keeps the last path, so the same network afterwards does not restart the media.

## Consequences

- A blocked network counts as offline. In a call this does not happen in the background, because the call service keeps the network.
- Code that adds a sink to a track without the ledger brings the crash back.
- The registration on return costs two system calls.
- A network that Android reports as lost or blocked and then gives back does restart the media.

## Alternatives considered

- **Check "is it closed" before each `removeSink`:** the track can be freed between the check and the call.
- **Close the transport on the main thread:** it can take seconds ([ADR 0090](0090-slow-android-call-work-stays-off-the-touch-thread.md)).
- **Only read `activeNetwork` again when the app opens:** the block can end a moment after that, and the old answer would stay.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/VideoSinkAttachment.kt`: `VideoTrackLedger`, `VideoSinkAttachment`
- `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `removeConsumer`, `retireReceiveTransport`, `FirstDecodedVideoFrameObserver`
- `apps/conclave-skip/Sources/Conclave/Skip/CallForegroundService.kt`: `onStartCommand`, `answerWithoutACall`, `stopCallService`
- `apps/conclave-skip/Sources/Conclave/Skip/CallNotificationBridge.kt`: `hasCall`
- `apps/conclave-skip/Sources/Conclave/Skip/NetworkReachabilityMonitor.kt`: `DefaultNetworkWatch`, `refresh`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/ReceivedMediaThreadTests.kt`, `VideoSinkAttachmentTests.kt`, `CallNotificationLaneTests.kt`, `NetworkReachabilityMonitorTests.kt`
