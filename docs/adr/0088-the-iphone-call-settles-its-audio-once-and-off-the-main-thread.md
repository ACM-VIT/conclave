# 0088. The iPhone call settles its audio once and off the main thread

- Status: Accepted
- Date: 2026-12-31

## Context

An iPhone with a public test build became slow in a call, in touch and in sound, and then closed. Its report shows the main thread waiting inside `overrideOutputAudioPort`, called from the handler that answers a route change.

The app set its category, preferred input and output override again after every route change. Each of these calls can change the route, and iOS reports each change to the app. So the app answered its own changes. We ran the old code, unchanged, against a fake audio session that posts the notices iOS posts. With AirPods or a headset connected, one tap on Speaker led to more than a million setter calls in half a minute and did not stop. With 5 ms for each call the main thread was busy for 16 of 27 seconds, and one wait took 8 seconds. With nothing connected it stopped after 28 calls. The app itself, on a simulator with the same fake phone, made 10,900 setter calls in a minute after AirPods were picked, and one wait on the main thread took 33 seconds.

Outside facts that shape the answer:

- The setters and most getters of `AVAudioSession` wait for the audio server. They have no time limit of their own.
- iOS clears the speaker override when the category changes (Apple QA1754). It does not say what happens when the same category is set again, and an app cannot read the override back.
- WebRTC sets its own category when it starts its audio unit, unless the session already matches its configuration. Its default configuration has neither the speaker default nor A2DP.
- `AVCaptureSession` holds one lock while it stops, until the camera server answers. Setting `session` on a preview layer takes the same lock. So does the notice it posts while stopping: an observer with `queue: .main` makes the poster wait for the main thread. If the main thread waits for that lock at the same moment, neither ever ends.

## Decision

- **One cause, one pass.** A tap, a call system event, an interruption, a media services reset or a device that comes or goes leads to one pass over the audio settings. A route change that matches what the last pass left behind is shown and not answered. A pass applies the choice the route owner holds at that moment, also when the owner has nothing to switch. The old code applied its last fallback there, and took a call off AirPods that had just come back.
- **Only differences are sent.** A pass reads the session and sends the category, the preferred input or the override only when it is not in place. There is one preferred input for each pass. We remember the last override we sent, because it cannot be read.
- **A choice is given up only when its device is gone.** We look for the device in the reading taken after the category and the activation. While the audio service restarts, or before our category is set, iOS lists no inputs or not all of them. Such a reading says nothing about a choice, and a pass that ends with one is not final.
- **One ordered lane.** Every audio session call runs on one serial queue. A result carries the call and the choice it was made for, and is dropped when the call has ended or a newer choice was made. The mic test, the speaker test and the start of a CallKit call use the same lane.
- **What follows a pass belongs to the call that asked for it.** A recovery report or a retry of an ended call never reaches the next one. Whoever waits for a pass always gets an answer: `configure()`, a retry, and the CallKit start, which the system waits for while the call begins.
- **The route comes last.** A pass stops at the first setting the system refuses. WebRTC audio is on by then, so a refused route costs the route and not the sound.
- **WebRTC gets our configuration.** We register our options as its configuration, so it finds nothing to change.
- **An output request has its own revision.** A microphone chosen while the request is pending does not change it. If the request fails, the earlier output comes back and the new microphone stays.
- **A refused route stays refused.** When iOS takes a route back within 3 seconds after we asked for it again, we accept the route iOS chose.
- **The preview layer belongs to the capture queue.** The settings page keeps one preview layer. The queue that starts and stops the camera also connects and disconnects it. Capture notices are observed without a queue and hop to the main actor.

## Consequences

- The same taps now send 2 to 7 settings, and the main thread waits for none of them.
- The route shown on screen can be behind the system by one round trip. The owner's pending state covers that.
- `setActive(true)` is still repeated when a call has no CallKit call behind it. The session cannot tell us that it is inactive, and WebRTC may have made it so. It does not change the route.
- Code that needs the session ready must `await configure()` and check again that it is still wanted.
- New audio session calls go through `CallAudioSystem`. A call next to it is outside the order and can bring the loop back.
- The tests run each case for both answers to the open question about the override, and for the route change reasons 1, 4 and 8. A real iPhone may still post something the fake does not.

## Alternatives considered

- **Ignore route changes for some time after our own call:** rejected. It hides the loop, and it also hides a headset that is unplugged in that time.
- **Limit how often the settings are sent:** rejected. The loop would go on, only slower.
- **Ignore the reasons for category and override changes:** rejected. iOS also reports our own input change as a new route configuration, and another app or Control Center can cause the same reasons.
- **Fix the loop and stay on the main thread:** rejected. One call can wait for seconds when the audio server is busy, and nothing on screen moves in that time.
- **An actor in place of a queue:** rejected. The order of calls matters more than isolation here, and unstructured tasks do not promise to reach an actor in the order they were made.

## Code

- `apps/conclave-skip/Sources/Conclave/Core/Call/CallAudioSession.swift`: `CallAudioSession`, `answerRouteChange`
- `apps/conclave-skip/Sources/Conclave/Core/Call/CallAudioLane.swift`: `CallAudioSystem`, `CallAudioWorker`, `CallAudioLane`
- `apps/conclave-skip/Sources/Conclave/Core/Call/CallAudioPlanner.swift`: `CallAudioPlanner`
- `apps/conclave-skip/Sources/Conclave/Core/Call/CallAudioSession+iOS.swift`: `DeviceCallAudio`
- `apps/conclave-skip/Sources/Conclave/Core/Audio/LanedMicTest.swift`: `LanedMicTest`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/CaptureNotice.swift`: `CaptureNotice`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/LocalPreviewController.swift`: `settingsLayer`
- `apps/conclave-skip/Tests/ConclaveTests/CallAudioSessionTests.swift`
- `apps/conclave-skip/Tests/ConclaveTests/CallAudioLaneTests.swift`
- `apps/conclave-skip/Tests/ConclaveTests/LanedMicTestTests.swift`
- `apps/conclave-skip/Tests/ConclaveTests/CaptureNoticeTests.swift`
