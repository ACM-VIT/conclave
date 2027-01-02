# 0114. A call that hears nothing says so and returns with the network

- Status: Accepted
- Date: 2027-01-02

## Context

The internet can die while the laptop stays on its Wi-Fi. Nothing in the browser says so: `navigator.onLine` stays true, and the sockets stay open. In the 2027-01 user sweep a person in such a call read nothing for 45 seconds (findings `web-survive` 2, 3, 4, 5, 7 and 9), and when the network was back the page often waited out a pause of up to 64 seconds.

What a browser can know, measured in Chrome on real calls:

- An open media path answers connectivity checks (STUN) for as long as it is open, also when nobody sends sound or picture. Chrome sends one about every 2.65 seconds, and in a healthy call never more than one waits for its answer.
- When the path dies, Chrome asks faster, about 16 times a second from 2.5 seconds on. After 3.2 seconds at least ten checks are unanswered. Chrome itself says `disconnected` after 6.3 seconds and `failed` after 16.
- Since ADR 0101 the server pings every 5 seconds. Unless it asks, a page cannot know sooner than that whether its server line still lives.
- The server's packet counts (`getSenderPacketCounts`) are counted where packets reach the server. A colleague whose own line died sends nothing there.
- A dial into a dead network hangs, and the operating system repeats it at growing distances, so it can open many seconds after the network. Chrome opens one WebSocket to an address at a time: a second dial only waits behind the first. After about two dozen failed ones it also holds back each new one for 1 to 5 seconds. Ordinary requests have neither limit.
- `socket.disconnect()` and `engine.close()` do nothing to a dial that is still opening (engine.io-client 6.6). It stays open behind the page and keeps every later dial waiting, in a replay until the end of the call.
- A page that slept or hung for some seconds has heard nothing meanwhile. That says nothing about the network.
- Chrome runs the timers of a hidden tab once a minute when the tab makes no sound and has no peer connection in use. To a page that counts seconds, every such minute looks like a wake.

## Decision

1. **A media path is silent on two pieces of evidence together.** At least five connectivity checks are unanswered, and nothing at all, no answer and no byte, was heard for 2.5 seconds plus two round trips. Or the browser itself says `disconnected` or `failed`. The checks are those of the candidate pair in use, as the statistics name it, because Chrome also asks spare pairs that nobody can reach. Until it has chosen one, all pairs count. An answer on any pair is an answer. Only a path that had been open is judged. Missing sound or picture is never evidence, because people mute, tiles are hidden and shares stand still.
2. **A late look starts the measurement over.** When the page looks more than 2.5 seconds after its last look, it was hung or asleep, and what it missed does not count. Statistics that are refused or not there after 2 seconds are no reading: they change no verdict, and each path is read on its own, so one that stalls holds up neither the other path nor the transport that replaces it. If an ICE restart can never be measured, also because the browser counts no checks, its `connected` decides.
3. **The verdict stays until something is heard**, also across a rebuilt transport. A notice that comes and goes while nothing changed would be worse than none.
4. **The person reads "Reconnecting…", the words the app already uses**, as soon as one open path is silent. A person without any media path reads it when the server leaves a question unanswered for 3 seconds. The question is asked when the server's ping is overdue.
5. **A path that went silent gets its ICE restart at once.** It no longer waits for the browser's word or for a grace period. The question has no time limit of its own: while the line is dead too, it simply stays open and is answered when the network returns. The server answers it in every case, so on a living line no answer gets lost, and a dead line closes after the ping timeout at the latest. The question ends with the line or with the transport it is about. A path that stays silent is restarted again every 30 seconds, and never while its rebuild is running.
6. **The server line is given up only when no media is heard.** A question that stays unanswered for 10 seconds, or 3 seconds after waking up, closes the transport under the socket, and the page dials again. The page really asks when it wakes up, also in the waiting room, where it has no media to look after. The server sees a lost connection and keeps the seat (ADR 0101). While sound and picture arrive, a stalled line is left alone, because a rejoin would cost more than a wait.
7. **Silence of somebody else is never a fault of my network.** When nothing arrives on an open receive path, the page asks the server how many packets the others delivered. Only packets that reached the server and did not reach this page count, in two samples. People the server shows away are not expected at all.
8. **Evidence that the network is back starts the next attempt at once.** That is the browser's `online`, waking up, a path that is heard again and the person coming back to the tab. The first three also replace a dial that hangs. None of them starts the count of attempts over, so a network that comes and goes still reaches the end, and after that the next sign starts a new count. A gap between two looks is a wake after 5 seconds, in a hidden tab only after 90.
9. **A pause between attempts is at most 3 seconds and is spread over its second half at random**, so the calls of a restarted server do not all return in one instant. It is counted from the start of the last attempt: one that nobody answered has taken its time already and is followed at once, and one that was turned away in an instant is not. Attempts are counted, not timed, so a night with a closed lid uses up none.
10. **One dial at a time, and the same address is asked every 2 seconds beside it** with an ordinary request (`/health`, any answer counts). The first question goes out together with the dial. If that one is answered, the network works and the dial is only slow, so it keeps its full 15 seconds. If a later one is answered, the dial is from before the network: it is hung up, and a new one starts.
11. **Hanging up closes the transport under the socket**, because nothing above it ends a dial that is still opening.
12. **The join route gets 2 seconds when a token is in hand.** After that the page dials with the token it has, and the question stays open beside the dial. The next attempt takes its answer, so a call that moved to another server learns the new address however slow the route is. A page without a usable token waits for the route as before.
13. **The old media paths are closed when the new server line is open, or when the page stops trying.** The server keeps them until the seat joins again, so sound goes on while the page dials. A page that was refused for good must not go on sending and playing.
14. **A device that ends while the call reconnects is taken again after the rejoin.** The person's choice does not change. If the device is gone, the message for a missing device appears, as it does inside a call.
15. **After a rejoin nobody presents whom the server does not name**, unless this person's own share is still running. A new presenter appears when their picture is there, as in the call, so a person who hides all video still hears the share.

## Consequences

- A notice can appear for a real outage of 4 to 5 seconds that heals by itself.
- The page reads the statistics of two transports once a second.
- A path that loses five checks in a row and everything else for 2.5 seconds is called silent although it might have come back. The price is one "Reconnecting…" and one ICE restart.
- A server that was killed is still unreachable for its rooms until their lease of 45 seconds ends (ADR 0027). Only the wait after that is gone: in a replay with a spare server the call was back after 37 seconds instead of 65.
- While only the line is broken, the page shows "Reconnecting…" although sound and picture go on, as before.
- A rejoin still replaces both media paths, so a broken line costs a short gap in the sound. Keeping the paths across a rejoin needs the server to move transports from the old seat to the new one, and was left out.
- Every dial of a reconnect brings one small request to the call server with it, and one more every 2 seconds for as long as the dial hangs. A dial that is refused ends them at once.
- A browser whose statistics have no candidate pairs is judged by its own `disconnected` and `failed` alone.
- A laptop that slept for less than 90 seconds with the call in a hidden tab is not seen waking. The page then finds a dead line by its usual question.
- One question about packets may name 256 streams instead of 16, so that nobody in a large call is left out. The server reads each sender at most once in 750 ms, whoever asks. The call server has to know the new limit before or together with the page.

## Alternatives considered

- **Wait for `disconnected`:** rejected as the only evidence. It comes after 6 seconds in Chrome, and Safari and Firefox take their own time.
- **Watch received bytes alone:** rejected. Alone, among muted people or with a still share nothing arrives for minutes in a perfect call.
- **Close the line as soon as a ping is missing:** rejected, as in ADR 0101. A line that stalls for 7 seconds while the person is heard is not worth a rejoin.
- **Judge a colleague's silence by the producer score:** rejected. It arrives by the same line, late, and stays at its last value when the sender vanishes. That is how the wrong person was told "Your network is blocking audio and video".
- **Start a new dial every 2 seconds beside the old one:** built, measured and rejected. Chrome queues them, and the many failures make it hold back the dial that would have worked.
- **Ask the join route anew beside each dial, as the sign that the network is back:** built and rejected. The join requests of a guest run one after the other, so that each carries the pass from the last answer, and a hanging one holds up all others. The route also says nothing about the call server. The one question that stays open (12) is asked once, and nothing waits behind it.
- **Retry without a pause:** rejected. Every call of a restarted server would return in the same moment.
- **Limit retries by time:** rejected. A closed lid would use the time up.
- **Ask about packets in batches of 16, one after the other:** rejected. It finds a missing speaker later in a larger call, and the check after an ICE restart would have to know in which batch they were.
- **Use the quick way past the join route only once:** rejected. A route that hangs would then hold up every later attempt for 15 seconds although the call server is back.

## Code

- `apps/web/src/app/lib/call-hearing.ts`: `readTransport`, `listenToPath`, `isCutOff`, `shouldAskLine`, `shouldGiveUpLine`, `askLineAfterWaking`, `isWake`
- `apps/web/src/app/hooks/useCallHearing.ts`: `useCallHearing`
- `apps/web/src/app/lib/media-path-recovery.ts`: `advanceArrivalWatch`, `packetsGoMissing`, `streamShouldFlow`
- `apps/web/src/app/lib/reconnect-request-policy.ts`: `reconnectPauseMs`, `resolveInFlightReconnectRequest`
- `apps/web/src/app/lib/sfu-socket.ts`: `openSfuSocketAfterOutage`, `hangUp`, `closeLine`
- `apps/web/src/app/lib/join-lookup.ts`: `createJoinLookup`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `attemptIceRestart`, `recoverPath`, `recoverActiveMeeting`, `handleReconnect`, `stopReconnecting`
- `apps/web/src/app/hooks/useMeetMedia.ts`: `handleLocalTrackEnded`
- `apps/web/src/app/lib/in-call-alerts.ts`: `deriveInCallAlerts`
- `apps/web/test/call-hearing.test.ts`, `apps/web/test/call-cut-off.test.tsx`
