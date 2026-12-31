# 0091. The iPhone app keeps slow calls off the touch thread

- Status: Accepted
- Date: 2026-12-31

## Context

The iPhone app froze for short moments during calls. We recorded the touch thread on a simulator, in a call with seven other people, while going through every settings page, chat, the panels, rotation, and home and back. These calls held the thread:

- Adding one person's video or sound: up to 114 ms each, once per stream. libmediasoupclient's `Consumer` and `RecvTransport` calls wait for WebRTC's own threads.
- Reading connection statistics: about 2,200 reads in a 15 minute call, every two seconds, and every second while the Connection page was open.
- Asking iOS for the list of cameras: about 11,500 times in the same call, because every change on screen asked whether the camera can be switched.
- Loading the server's codec list into libmediasoupclient: 76 to 154 ms at every join. A reconnect in the middle of a call joins again.
- The first video after an install: 1.2 seconds, while WebRTC compiled the small Metal programs that draw a frame.
- The sound for a raised hand (167 ms the first time) and the list of system voices (236 ms).

Every ten seconds the app also compares its streams with the server. It rewrote each person's state with the same values, and each write rebuilt the whole screen state, so the work grew with the square of the number of people.

libmediasoupclient's `RecvTransport` keeps its consumers in a plain map. Two threads must never use one receive transport at the same time.

## Decision

- Every call on the receive transport or one of its consumers runs on that transport's `receiveTransportOperationQueue`: consume, close, resume, ICE restart and statistics.
- Statistics are read and parsed in the background. The send transport's statistics have their own queue, because the send queue is held while the server answers a stream that has no reserved ID ([ADR 0075](0075-a-join-starts-before-the-click-and-shows-before-media.md)). Sound levels are asked for many times a second, so the caller gets the last finished reading.
- `configure` starts loading the codec list in the background, and creating a transport waits for it.
- After each wait the app checks `configurationGeneration`, and for a consumer its own generation, before it uses the result. A consumer that arrives too late is closed on the queue.
- `SystemReading` keeps the camera list and the camera permission. It reads them again in the background when a camera is connected or removed, when the app becomes active, and after a permission request. The main actor uses only what is already known. Until the first reading arrives the lobby treats the camera as present, then corrects itself.
- `VideoShaderWarmup` compiles WebRTC's drawing programs in the background at launch, from the source inside the WebRTC framework. Metal keeps the result, so the first frame finds it ready.
- Notice sounds play on one background lane, and one that has waited a second is dropped.
- Writing the same people, names or streams into the call's state announces nothing.

## Consequences

- A new receive call belongs on the consumer's `operationQueue`, never on the main actor.
- Statistics arrive a moment after they are asked for, so callers await them.
- A change of camera permission made in the Settings app is safe to miss, because iOS ends the app when it changes.
- `VideoShaderWarmup` finds the renderers by class name. If a WebRTC update renames them, the warm-up does nothing and the first frame is slow again.

## Alternatives considered

- **One queue for both directions:** a stream without a reserved ID waits for the server's answer, and nobody's video could be added in that time.
- **Reading statistics less often:** the freeze detection and the connection banner need them every two seconds.
- **Attaching the camera preview layer in the background:** a Core Animation commit there also lays out the window's views, and SwiftUI must be laid out on the main thread.
- **Collecting all state changes into one refresh per frame:** hides the repeated writes, and tests and callers rely on the refresh being immediate.

## Code

- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/WebRTCClient.swift`: `startDeviceLoad`, `loadedDevice`, `performTransportOperation`, `consumeOnReceiveTransport`, `closeReceiveConsumer`, `readTransportStats`, `checkVideoFreezes`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/TransportConnectGate.swift`: `ReceiveTransportConnectGate`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/SystemReading.swift`: `SystemReading`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/LatestReading.swift`: `LatestReading`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/CameraDeviceLookup+iOS.swift`: `CameraDeviceLookup`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/VideoShaderWarmup+iOS.swift`: `VideoShaderWarmup`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/NoticeLanes+iOS.swift`: `NoticeSoundLane`
- `apps/conclave-skip/Sources/Conclave/Core/State/MeetingState.swift`: `participants`, `displayNames`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `producerInfosById`
- `apps/conclave-skip/Tests/ConclaveTests/TransportConnectGateTests.swift`, `SystemReadingTests.swift`, `LatestReadingTests.swift`, `ENT3LobbyTests.swift`, `StagePoliciesTests.swift`
