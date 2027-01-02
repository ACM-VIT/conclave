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

**The app tries for five minutes.** The waits between tries grow from 1 s to 8 s. Five minutes covers a garage or a long tunnel, and ends before a phone in a pocket has spent an hour on a meeting that is over. A try that is due goes first, and the limit is checked after it, so a phone that slept for longer still tries once when it wakes, also when it fell asleep in the middle of a try. The clock counts the time the phone is asleep. iOS's usual clocks stop then, and five minutes could become an evening.

**No network, no tries.** While the system reports no network the app waits for it. It still tries every 20 s, because the report can be wrong behind a VPN. The app tries at once when a network returns or changes, when it comes to the front, and when the person presses "Try now". A try that is in flight when the network changes or the app comes to the front is dropped first, so two never run together. So is one that has made no progress for 25 s, or one that the network has outlived. For the rest of the app a try counts as reconnecting, not as joining. A change of network in the waiting room also joins again, because the old socket can look open for a long time.

**A try that is older than the network makes way for a new one.** A line can die without a word. A request that was sent into it waits for the system to send it again, and the pauses between those grow to many seconds, so the network could be back for 20 s before the try noticed. From the first second of each step of a try, the app asks the same server a small question, and again every 2 s. Every question has its own new connection. If the first one is answered, the line lives and only this step is slow, so it keeps its 25 s and is asked about no more. If a later one is answered after the first was not, the network came back after the step began, so the app drops the try and starts a new one at once. If none is answered, nothing changes. This is the rule that the web follows ([ADR 0114](0114-a-call-that-hears-nothing-says-so-and-returns-with-the-network.md), decision 10). A new try also asks for its token on a new connection, because the pool may hold the dead one.

**What the server says counts more than what the line does.** Removed, ended, locked, not found and a wrong code end the call at once, each with its own card. An answer that may change, such as a full room, ends it after five in a row. A failed connection, a timeout, a busy or restarting server never ends it before the five minutes. When the server names a wait, the app keeps to it, up to 60 s. The server marks an ended meeting with a field (`roomEnded`), because a host can write their own closing words.

**Microphone and camera stay until the new join is answered, and no longer.** The signalling line can be away while the media still flows. The old transports, the microphone and the camera close when the server answers, also when the answer is the waiting room. The sound route stays, so being let in starts both again, as chosen, on the same speaker or headset.

**A shared screen ends when the line is lost.** It never came back with a rejoin, because the system asks for the screen each time. While the line is away there is no button to stop it, so it may not go on.

**A tile keeps the same source for its picture for the whole call.** A new join takes the shared screen of someone else away and gives it back in one step, before anything is drawn. The stage used to throw the source of that tile away and make a new one. The tile on the screen still listened to the old one, so the slide stayed away for minutes while the picture arrived. `RendererBindingStore` now keeps one source for each tile until the call ends, and only its key changes.

**An ICE restart has eight seconds.** After that the app joins again.

**The switch is the person's choice, and the media follows it.** Only the person, a host, or a device that cannot work turns the microphone or camera off. What the WebRTC client reports about itself is never read back as the choice. It also says "off" when a start fails or an old transport closes, and it can say so after the person has chosen again. Turning off works on the old media at once, in the same step as the tap, and no later try can cancel it. Turning on waits for the join.

**One rule says whether a failure is the line's fault.** `RejoinFailurePolicy.isLineFailure` covers no network, an unreachable, busy or restarting server, a timeout, and a server that no longer knows this phone's media. Such a failure keeps the switch and joins again, wherever it happens: in a join, in a tap, or in a repair. Every other failure, such as a missing permission or a host who blocks microphones, turns the switch off and says why. For that, both WebRTC clients pass on the server's own words when it refuses a producer. The library reports only that nothing came back, which would look like a lost line and start one rejoin after the other.

**The end is the card on Home from ADR 0096.** It says the connection was lost and offers Rejoin. The reason and the end of the recovery reach the pages in one step, so no page opens in between. Giving up is part of the recovery, so a leave or a new join at that moment cancels it.

## Consequences

- The reconnecting line no longer shows "Attempt 2 of 5", because the number of tries says nothing about the time left. "Try now" appears from the second failed try, as before.
- A try costs a token request each time. In five minutes without a server that is about 40 small requests per phone, and with no network about 15.
- After 120 s the person joins as a new arrival. In a locked meeting they wait to be let in.
- While the app waits, an iPhone in the background keeps running only because the call's audio session is still active, and an Android phone because of its call service. Neither may end before the recovery does.
- A try that takes longer than a second costs one more small request, and a phone without a line sends one every 2 s, each given up after 8 s.
- A new final answer from the server needs a category in `MeetingErrorClassifier` and a place in `RejoinFailurePolicy`. Without one it counts as an answer that may change.

## Alternatives considered

- **Let the Socket.IO library keep reconnecting and only raise its limits:** rejected. It reuses the token of the lost connection, knows nothing about the network, and its `.reconnect` event means something else on each platform. ADR 0070 was written for the faults that came from that.
- **Keep trying for as long as the call screen is open:** rejected. A call lost in a pocket would use the battery and the microphone for hours.
- **Stop at 120 s, when the seat ends:** rejected. The person still wants to be in the meeting, and a normal join works.
- **Trust the system's report and never try while it says offline:** rejected. A wrong report would end a call that could have gone on.

- **Give each step of a try a shorter limit:** rejected. On a weak line a token, a socket and a join can each take more than ten seconds and still arrive. A limit that is short enough for a dead line would end those again and again.
- **Stop sending the moment the line is lost:** rejected for microphone and camera. A short cut of the signalling line alone would take the person's voice from the others for no reason, and an iPhone in the background keeps running only while its sound does. Turning off by hand works at once, and the server's answer ends the rest.
- **Let the client's report set the switch, and ignore it in the known bad moments:** rejected. That was the rule before. Each new moment needed a new exception, and a missed one turned a microphone off behind the person's back.

## Code

- `apps/conclave-skip/Sources/Conclave/Core/Session/CallRecovery.swift`: `CallRecovery`, `LineQuestion`, `CallRecoveryClock`, `JoinRefusal`, `RejoinFailurePolicy`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/NewLine.swift`, `apps/conclave-skip/Sources/Conclave/Skip/AndroidNativeHttpClient.kt`: requests that use no older connection
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `recoverLostLine`, `driveRecovery`, `askWhetherTheLineIsBack`, `settleRecoveryAnswer`, `restartIceOrRejoin`, `retireMediaOfLostLine`, `endScreenShareOfLostLine`, `rejoinsAfterLineFailure`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageStores.swift`: `RendererBindingStore`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/SfuLink.swift`, `apps/conclave-skip/Sources/Conclave/Skip/SfuLink+Android.kt`: one socket, never reopened
- `apps/conclave-skip/Sources/Conclave/Skip/SfuWebSocketFactory.kt`: the answer to a close frame
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/WebRTCClient.swift`: `webcamProduceFailures`; `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `produceFailures`
- `apps/conclave-skip/Tests/ConclaveTests/CallRecoveryTests.swift`: the rule from the first second to the fifth minute, and the switches, the media and the shared screen on the way
- `apps/conclave-skip/Tests/ConclaveTests/SocketIORecoveryTests.swift`, `apps/conclave-skip/Tests/ConclaveTests/Skip/SocketLineTests.kt`: a closed line is reported once and stays closed
- `apps/conclave-skip/Tests/ConclaveTests/Skip/MicrophoneReplacementRecoveryTests.kt`: a refused microphone carries the server's reason
