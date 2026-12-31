# 0094. An entry that stops gives the camera back to the join card

- Status: Accepted
- Date: 2026-12-31

## Context

Joining, waiting to be let in, a wrong code, a "no" from the host and a failed join used to be pages of their own. They are now states of the join card, so your own picture stays on screen the whole time.

ADR 0026 hands the card's live tracks to the meeting's device reducer on Join. Until now every attempt that did not reach the call then stopped those tracks, and the card came back with both devices off. With the picture on screen that is a visible blink, and trying again joins without the camera the person had on.

Opening the camera again instead is no way out. A second `getUserMedia` blinks too, can ask for permission again, and fails on machines where the first capture has not let go of the camera yet.

## Decision

There is one owner of the live tracks at any time, and an entry that stops hands them back.

1. The card owns the tracks until Join. The meeting's reducer and camera session own them from Join on, as in ADR 0026. While the entry runs, the card's microphone and camera buttons and menus act on the meeting (`meetingMedia`), not on the card's own capture slots.
2. When an attempt ends before the call (refused, declined, cancelled, no answer, wrong code), `returnCaptures` gives the card the tracks that are live and still wanted. No new capture starts. Trying again is an ordinary Join from the card.
3. Only wanted tracks go back: a device turned off while waiting is stopped, and a capture still pending at that moment is dropped. A noise-cancelled microphone goes back as its source track, and the processed copy is stopped.
4. Being removed, the room ending and the room closing still release everything through `releaseAllCaptures`. The person is not trying to get in any more.
5. With no card on the page to take them, `returnCaptures` stops the tracks. A hand-back can never leave a camera on with nothing showing it.
6. The meeting's camera session lets go of those tracks (`handOver`) before its choices are released, because releasing them stops every camera the session still owns.
7. An entry that handed its tracks back is over. A network that returns or a focused window does not pick it up again.
8. Effects run once. The card's own effects stop when the meeting's are ready, and start fresh when the camera comes back.

## Consequences

- One camera open covers the card, the wait, the call and any number of tries in between.
- The card shows the same device state before and after a refused attempt, and the next try publishes it.
- A new way for an entry to stop has to choose between `returnCaptures` and `releaseAllCaptures`. Choosing neither leaves the camera on.
- The camera light stays on after a "no", because the card's preview is still on. The camera button turns it off, as before joining.
- A reconnect that gives up during a call has no card behind it, so its tracks are stopped.
- Revisit if the card and the call ever live on different pages. Tracks do not survive a page load.

## Alternatives considered

- **Let the card keep its tracks and give the meeting clones:** rejected. Two owners could each turn the camera off or swap the device, which is the fault ADR 0026 removed. Stopping one clone also leaves the camera light on.
- **Keep the meeting as the owner after a refused attempt:** rejected. The card would need two sets of button rules for the same screen, depending on whether someone had pressed Join before.
- **Release everything and reopen the devices on the next try:** rejected. It blinks, can prompt again, and starts a capture right after entry was refused.

## Code

- `apps/web/src/app/lib/media-captures.ts`: `returnCaptures`, `onCapturesReturned`, `releaseAllCaptures`
- `apps/web/src/app/lib/camera-session.ts`: `handOver`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `capturesInUse`, `abandonEntry`, `returnLocalMedia`, `refuseEntry`
- `apps/web/src/app/components/JoinScreen.tsx`: `takeBackPreview`, `meetingMedia`
- `apps/web/test/join-card-hand-back.test.tsx`: one capture and the same tracks after a "no", a cancel and a refusal
- `apps/web/test/media-captures.test.ts`: what a hand-back keeps and stops
