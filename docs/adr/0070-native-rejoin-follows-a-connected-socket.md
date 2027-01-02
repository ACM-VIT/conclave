# 0070. Native rejoin follows a connected socket

- Status: Superseded by [0102](0102-a-phone-keeps-trying-until-the-person-leaves.md)
- Date: 2026-12-29

## Context

After a short SFU outage, an iPhone could reconnect its Socket.IO namespace and stay on the reconnecting screen. Socket.IO-Client-Swift emits `.reconnect` when the engine loses its connection and starts retrying. The app treated that event as a successful reconnect. The Swift library also skips the normal disconnect callback when it starts these retries, so the meeting never recorded that it needed to rejoin.

Socket.IO on Android uses Engine.IO's OkHttp listener. The listener handles `onClosed` and inherits the default `onClosing`, which does nothing. When the server sends a WebSocket close frame, OkHttp waits for the client to send its close frame before it reports `onClosed`. This can leave Engine.IO waiting for its heartbeat timeout.

## Decision

- On iOS, report transport loss when `.reconnect` arrives. Report a namespace disconnect with the same reason that Android uses, so the app can distinguish a drain with a restart notice from a server-ended session.
- On both platforms, resume the meeting from the authenticated namespace connect event. The meeting uses its existing fresh join token, room recovery pass, and media setup path. If the socket closes during that setup, the rejoin takes the existing retry path.
- Give Android's SFU WebSocket factory an OkHttp listener that replies to a server close frame. Engine.IO still owns the connection lifecycle and receives OkHttp's normal close callback. Heartbeat timings stay the same.
- When the server refuses the token during a reconnect, ask for a fresh one at once on both platforms. The Java client reports a refusal and a failed transport with the same `connect_error` event. Only a failed transport carries a `Throwable`, and Engine.IO keeps retrying those by itself.

## Code

- `SocketIOManager.swift` translates the Swift socket events.
- `SocketIOManager+Android.kt` registers the Android namespace callbacks and uses `SfuWebSocketFactory.kt`.
- `MeetingViewModel.swift` owns room and media recovery.
- `SocketIORecoveryTests.swift` exercises the Swift client events. `SfuWebSocketFactoryTests.kt` sends a WebSocket close frame and waits for the close callback while the server keeps TCP open.
