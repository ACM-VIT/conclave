# 0115. Opening a call twice asks before you are in it twice

- Status: Accepted
- Date: 2027-01-02

## Context

Somebody who opened the link of a call they were in, in a second tab or on a second laptop, was in it twice. The join card said only how many people were there, and counted them. After Join everybody saw two of them, and two devices in one room echo.

[ADR 0101](0101-a-dropped-person-is-shown-away-and-comes-back-to-their-own-seat.md) passes a seat on when it is absent. A seat that is not absent is another device and stays, because some people want that: a second camera, or a laptop next to a phone. Google Meet asks. Its main button is "Switch here", joining as well stands below it, and its Companion mode keeps the microphone and the meeting audio of the second device off.

## Decision

**A join says what it wants with the person's other seats.** The field is `ownSeats`:

- `ask` is the plain Join on the card. If the same person holds a healthy seat in the call, the server refuses with `ALREADY_IN_CALL_ERROR`, before anything in the room changes, and the card asks.
- `switch` moves the call. The healthy seat passes on exactly as an absent one does, through `staleSameIdentitySeats` and `vacateSeat`.
- `beside` joins as another device. It is also what a join without the field means: an automatic reconnect, a phone, a viewer, and a page that joins without a card, such as the recorder. The web sends its choice until it is in the call and not again, so two devices that are both meant to be there do not push each other out after a restart of the server.

1. **Who is the same person is decided by the same proof as in ADR 0101**: the account, or a key bound to the same guest pass by a token for this room.
2. **The card knows before the click, and only for the person themselves.** The lookup behind "3 people here" answers `viewerIsHere`. It goes by the account or by the passes in the HttpOnly cookies. The session id in the address of the request proves nothing and is not used for it. The same lookup no longer counts the person's own seats.
3. **The refusal is the rule, the lookup is the courtesy.** A click that is faster than the lookup, or a lookup that failed, cannot put somebody in twice. A duplicated tab that joins this way is not asked: it carries the session id of the first, and the server cannot tell it from a reload whose old line still looks healthy. So the call moves and the first tab is told.
4. **Only a seat on stage that is not absent counts.** An absent one is taken over without a question. Somebody who watches a webinar is not in the call, and the viewer page never takes a seat on stage.
5. **Switching gives no new right.** Blocks, removals, "no guests" and the lock are judged as for any join, and a refused or waiting switch leaves the old seat as it is. It needs no free place and no invite code, because the person holds a place and has given the code. That now holds for an absent seat too.
6. **The old page is told.** It gets `seatMoved` before its connection is closed. It stops its camera, microphone and share, and shows the end screen with Rejoin, which leads back to the card. It does not join by itself: the two tabs would take the call from each other.
7. **A second device starts silent in both directions**: its microphone is off and the volume of the call is zero, with a notice that turns the sound on. It takes a session id of its own, because a duplicated tab carries the id of the first and would take its seat. A connection is issued for one room and one session, so the new id opens a new one.

What the seat holds moves or ends like this:

- The role of host and the captions follow the person (ADR 0101).
- **A shared screen ends.** The picture comes from a capture that belongs to the old tab, and no browser can hand it to another one. The screen is free at once, and the person can share again from the new tab.
- A raised hand is lowered, as for every seat that passes on.
- A game or a pin stays with the old seat id, as in ADR 0101.

## Consequences

- The others see one tile that stays in its place. Its picture and sound are missing for about a second, until the new tab sends its own.
- Nobody is told of a move, not by a sound and not by the announcements for screen readers. This now holds for a return after an absence too, which used to be read out as "Ann joined" although nobody had been told that Ann left.
- The second action stands in the row of the room code, where "Start a new meeting" stands for an unknown code, so the card does not move when the answer arrives.
- The phone apps do not send `ownSeats` and still join as another device. Their call ends cleanly when a web tab takes the seat, in the words of a lost connection, because they do not know `seatMoved`.
- Volume zero also mutes the element. An iPhone ignores the volume a page sets.
- A video in the Watch app has its own volume and can still be heard on a second device.
- A laptop that slept while its person went on elsewhere connects by itself when it wakes, and is then a second device. Ending it would also end a second device that lost its network for two minutes on purpose or not, and the server cannot tell the two apart.

## Alternatives considered

- **Always move the call, without asking:** rejected. Two devices on purpose would be impossible.
- **Only show the lookup's answer on the card:** rejected. It can fail or come after the click.
- **Let the page find out that it is a duplicate:** rejected. The browser reports a duplicated tab and the same address typed again as the same kind of navigation. A Web Lock on the session id told them apart in Chrome, but its answer comes after the page has chosen its id, and one wrong answer would refuse the Join of a page that was only reloaded.
- **Ask with a dialog after Join:** rejected. The card already has a main button and a place for a second action.
- **Hand the share to the new tab:** not possible. `getDisplayMedia` needs a click and a choice in the tab that captures.
- **Recognise the other tab inside the browser, with a `BroadcastChannel`:** rejected. It knows nothing of a second laptop, and the server has to decide anyway.

## Code

- `packages/meeting-core/src/own-seats.ts`: `ownSeatsSchema`, `ALREADY_IN_CALL_ERROR`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `seatsInTheCall`, `staleSameIdentitySeats`
- `packages/sfu/config/classes/Room.ts`: `isInTheCall`, `countOthersPresent`
- `packages/sfu/server/http/createApp.ts`: `viewerIsHere`
- `apps/web/src/app/lib/join-card.ts`: `withViewerInCall`, `isInCallElsewhere`, `OWN_SEATS`
- `apps/web/src/app/components/JoinScreen.tsx`: `enterMeeting`
- `apps/web/src/app/meets-client.tsx`: `handleEntryStart`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `connectSocket`
- `apps/web/src/app/components/SecondDeviceSoundNotice.tsx`: `SecondDeviceSoundNotice`
- `apps/web/src/app/lib/meeting-announcements.ts`: `diffRoster`
- `packages/sfu/test/own-seats.test.ts`: who may switch, and what the others hear
