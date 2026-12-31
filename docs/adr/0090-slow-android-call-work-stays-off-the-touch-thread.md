# 0090. Slow Android call work stays off the touch thread

- Status: Accepted
- Date: 2026-12-31

## Context

Android runs touches and drawing on one thread, the main thread. Each call into the system's audio service, and each call into the mediasoup library, blocks the thread that makes it until another process or a WebRTC thread answers. In a call with three other people on a busy emulator, one received video cost up to 330 ms, loading the mediasoup `Device` 260 ms, and one audio question up to 194 ms, all on the main thread.

The audio work also repeated itself. The app sets the sound route, Android reports the change, and the app answered by setting the route again. With a headset that refuses the route, that never ended: 147 requests in one minute. A timer also set the whole audio mode again every 10 seconds, whether or not anything had changed.

## Decision

- `CallAudioRouter` is the only code that sets the call's audio mode and route. It runs on one thread, `CallAudioLane`. It reads what the system has now and sends only what differs.
- A route the system refuses is asked for at most three times. A new choice, a changed set of devices, or ten seconds of the route holding starts the count again. Android listing the same devices again does not. A request that still waits for its answer is kept when the devices change, so it is not sent twice.
- Restarting a failed microphone recording follows `CallAudioRepairPacer`, which spaces the attempts out. Before, the app's own route notice cancelled every restart. Now that a restart really runs, a microphone that never starts would restart without end.
- mediasoup calls run on lanes. The send transport and the receive transport each have their own, and `Device.load` and transport creation share a third. The work of one transport stays in the order it was asked for.
- A result that comes back from a lane counts only if the call, the transport and the producer are still the ones it was asked for. Otherwise it is closed on the same lane.
- Sound levels shown on screen are the last finished reading. Asking for one starts the next reading and never waits.
- The call notification is built and posted on its own thread, newest content only. All call services in the app share one order, and `startForeground` counts in it. A service that is still posting when the next call starts cannot leave its text on that call. `startForeground` stays on the main thread, because Android ends the app when that call comes late.
- A change in a running call goes straight to the running service. Starting the service again for each mute press blocked the main thread for up to 507 ms.
- Settings for the small window are sent from their own thread, newest only. Opening the window and turning automatic opening off stay on the main thread. They drop older settings that are still waiting and let one that is being sent finish first, because automatic opening must be off before another app opens on top.

## Consequences

- A slow headset, a slow stats read or a large room delays that work and not the screen.
- `configure` returns before the `Device` has loaded. Whoever needs the `Device` waits for `deviceLoadJob`.
- A route change shows in the UI after the system has taken it, not as soon as it was asked for.
- Audio code that reads `AudioManager` on the main thread would bring the problem back. New route code belongs in `CallAudioRouter`.
- Switching a microphone or camera track on or off still happens on the main thread, and WebRTC makes that wait for its own thread. The longest wait measured was 69 ms, while the send transport was being created. Moving it would let a late "on" arrive after the person has muted.
- The receive lane uses `SendTransportLane`. The class was written for sending and kept its name.

## Alternatives considered

- **Ignore route events for a moment after each change:** a real change in that moment is lost, and a slow loop is still a loop.
- **One lane for all media work:** a slow receive call would hold back the microphone.
- **`Dispatchers.IO` for each call:** calls could overtake each other, and mediasoup transports and Android's audio mode both depend on order.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/CallAudioRouter.kt`: `CallAudioRouter`
- `apps/conclave-skip/Sources/Conclave/Skip/CallAudioLane.kt`: `CallAudioLane`
- `apps/conclave-skip/Sources/Conclave/Skip/CallAudioRepairPacer.kt`: `CallAudioRepairPacer`
- `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `loadDevice`, `createTransport`, `readTransportStats`
- `apps/conclave-skip/Sources/Conclave/Skip/SendTransportLane.kt`: `SendTransportLane`
- `apps/conclave-skip/Sources/Conclave/Skip/LatestReading.kt`: `LatestReading`
- `apps/conclave-skip/Sources/Conclave/Skip/OngoingNotification.kt`: `OngoingNotification`
- `apps/conclave-skip/Sources/Conclave/Skip/CallForegroundService.kt`: `updateRunning`
- `apps/conclave-skip/Sources/Conclave/Skip/PipWindowParams.kt`: `PipWindowParams`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/CallAudioRouteRepeatTests.kt`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/ReceivedMediaThreadTests.kt`
