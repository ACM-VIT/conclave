# 0102. A phone keeps trying until the person leaves

- Status: Accepted
- Date: 2027-01-02

## Context

A lift, a tunnel, a garage or the walk from Wi-Fi to mobile data takes the line away for seconds or minutes. In a real call on an iPhone the app gave up after five tries, which took 23 seconds when each try failed at once. It put the person on "Ready to join?" without a word, and did nothing when the network came back. Google Meet keeps trying for minutes and comes back alone.

Five things worked against each other:

- The Socket.IO library reopened the socket on its own timer, while the app ran a retry loop, a watchdog with a limit of 120 s and a check for stalled joins. Each had its own flags.
- Tries were spent while the phone knew it had no network.
- A network that returned was ignored when a try was in flight or the app had given up.
- After a change of network the app asked for new ICE parameters over a socket that could be dead. Two such questions in a row could wait 30 s each before it joined again.
- When the app gave up, the recovery state ended a moment before the call did. In that moment the app looked like someone entering a meeting, so it opened the join page over the card that says the connection was lost.

The SFU keeps a seat for 120 s. After that the same join request gives the person a new seat, so the app has no reason to stop at that point.

## Decision

**`CallRecovery` is the only owner of a lost line.** It is idle, waiting or trying. It knows when the line was lost and when the next try is due, and answers one question: what to do now. `MeetingViewModel` does what it says and holds no other recovery flag. The clock and the pause are passed in, so tests run five minutes in no time.

**The sockets do not reopen themselves.** A socket that closes is reported once and thrown away. Each try asks for a new token, opens a new socket and joins, which is the same path as a first join. Android's WebSocket listener still answers a close frame from the server. Without that answer OkHttp keeps the closed line until the heartbeat runs out, which takes more than a minute.

**The app tries for five minutes.** The waits between tries grow from 1 s to 8 s. Five minutes covers a garage or a long tunnel, and ends before a phone in a pocket has spent an hour on a meeting that is over. A try that is due goes first, and the limit is checked after it, so a phone that slept for longer still tries once when it wakes.

**No network, no tries.** While the system reports no network the app waits for it. It still tries every 20 s, because the report can be wrong behind a VPN. The app tries at once when a network returns or changes, when it comes to the front, and when the person presses "Try now". A try that was in flight on the old network is dropped. So is one that has made no progress for 25 s.

**What the server says counts more than what the line does.** Removed, ended, locked, not found and a wrong code end the call at once, each with its own card. An answer that may change, such as a full room, ends it after five in a row. A failed connection, a timeout, a busy or restarting server never ends it before the five minutes. The server marks an ended meeting with a field (`roomEnded`), because a host can write their own closing words.

**Sound and picture stay until the new join is answered.** The signalling line can be away while the media still flows. The old transports close only when the server has let the phone in again.

**An ICE restart has eight seconds.** After that the app joins again.

**Only the person, or a host, turns the microphone or camera off.** A microphone or camera that could not start because the line was away keeps its switch on and starts with the next try. A mute is applied on the phone first and is never undone by an answer, an error or a rejoin.

**The end is the card on Home from ADR 0096.** It says the connection was lost and offers Rejoin. The reason and the end of the recovery reach the pages in one step, so no page opens in between.

## Consequences

- The reconnecting line no longer shows "Attempt 2 of 5", because the number of tries says nothing about the time left. "Try now" appears from the second failed try, as before.
- A try costs a token request each time. In five minutes without a server that is about 40 small requests per phone, and with no network about 15.
- After 120 s the person joins as a new arrival. In a locked meeting they wait to be let in.
- While the app waits, an iPhone in the background keeps running only because the call's audio session is still active, and an Android phone because of its call service. Neither may end before the recovery does.
- A new final answer from the server needs a category in `MeetingErrorClassifier` and a place in `RejoinFailurePolicy`. Without one it counts as an answer that may change.

## Alternatives considered

- **Let the Socket.IO library keep reconnecting and only raise its limits:** rejected. It reuses the token of the lost connection, knows nothing about the network, and its `.reconnect` event means something else on each platform. ADR 0070 was written for the faults that came from that.
- **Keep trying for as long as the call screen is open:** rejected. A call lost in a pocket would use the battery and the microphone for hours.
- **Stop at 120 s, when the seat ends:** rejected. The person still wants to be in the meeting, and a normal join works.
- **Trust the system's report and never try while it says offline:** rejected. A wrong report would end a call that could have gone on.

## Code

- `apps/conclave-skip/Sources/Conclave/Core/Session/CallRecovery.swift`: `CallRecovery`, `JoinRefusal`, `RejoinFailurePolicy`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `recoverLostLine`, `driveRecovery`, `settleRecoveryAnswer`, `restartIceOrRejoin`, `isLineAway`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/SfuLink.swift`, `apps/conclave-skip/Sources/Conclave/Skip/SfuLink+Android.kt`: one socket, never reopened
- `apps/conclave-skip/Sources/Conclave/Skip/SfuWebSocketFactory.kt`: the answer to a close frame
- `apps/conclave-skip/Tests/ConclaveTests/CallRecoveryTests.swift`: the rule from the first second to the fifth minute
- `apps/conclave-skip/Tests/ConclaveTests/SocketIORecoveryTests.swift`, `apps/conclave-skip/Tests/ConclaveTests/Skip/SocketLineTests.kt`: a closed line is reported once and stays closed
