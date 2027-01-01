# 0101. A dropped person is shown away and comes back to their own seat

- Status: Accepted
- Date: 2027-01-02

## Context

A seat outlives its connection for two minutes (`disconnectGraceMs`), so that a person whose network fails comes back to the same place. Until now that time was silent, and in real calls it looked broken:

- A crashed browser left a frozen tile for 120 seconds. A laptop that lost power left it for 201 seconds, because the server only asked every 25 seconds and then waited 60 for the answer.
- Nobody was told. The notice "reconnecting" existed on every client, but commit fa102ca06 had stopped sending it: a healthy tab in the background can miss a heartbeat, and its person was called away while still talking.
- The dead person's shared screen stood frozen just as long, and nobody else could present.
- A guest who came back after a crash got a second tile beside the first. A guest's public key differs in every tab (ADR 0037), and the join looked for the old seat by that key.

## Decision

One record says that a seat is without its person: `Absence`, one per seat, in `Room.absences`. It holds when the person was last heard, whether the others were told, and what has to be undone when it ends. A seat with no record is present. The record replaces a timer, a second timer, a socket id, a start time and a notice time that were kept in step by hand.

1. **Two things start an absence.** A closed connection does, at once. A connection that is open but has left a ping unanswered does when no media arrives either. The server now pings every 5 seconds instead of every 25.
2. **Silence is judged on media, not on the heartbeat alone.** The bytes received on the seat's transports are read one second after the drop, so packets on their way do not count, and then every three seconds. As long as they grow nobody is told anything and nothing ends. This is what makes the notice safe to send again: somebody who can be heard is never shown away.
3. **The others are told after 4 seconds** of silence, and told again when the person is back. A drop that heals sooner shows nothing. Somebody who joins meanwhile is told after their own join is answered, because the answer resets what a client knows about everyone.
4. **A shared screen ends 15 seconds after the drop.** A presenter who loses Wi-Fi for 10 seconds needs a few more to join again, and keeps the share. After that it only blocks the next presenter. Until then the label on the shared picture says that the presenter is reconnecting. A presenter who returns later shares again without a click if the screen is still free, and is told if somebody else took it.
5. **The seat ends 120 seconds after the person was last heard**, however the silence began.
6. **A person who comes back takes their absent seat.** The join ends every absent seat of the same person: the same account key, or for a guest a key bound to the same pass, proven by a token for this room. A name proves nothing. A seat that is not absent is another device and stays. The `userLeft` of the old seat then names the new one in `replacedBy`, and the web swaps the tile where it stands, with no sound and no second tile.
7. **A return can be faster than the server's notice.** When a seat falls silent and the same person already sits in a seat taken after this one was last heard, the silent one ends at once instead of being shown away.
8. **Kept seats are not people.** The join card and the count over the list of people leave out everyone shown away. Their row stays in the list, marked, so that a host can still remove them.

An absent seat whose connection is still open is closed on the transport level when it ends. Its client then joins again by itself as a second device. A Socket.IO disconnect would tell it the call is over.

## Consequences

- The ping interval is `SFU_SOCKET_PING_INTERVAL_MS`, now 5000 by default. A call of 50 people costs about 8 more pings a second.
- A laptop that loses power is shown away after 4 to 9 seconds.
- Someone with microphone and camera off in a silent call sends almost no media. If their signalling also stalls they are shown away although they can hear. Nothing they do in the meeting would reach the others then either.
- STUN checks are not in the byte counts of mediasoup, so an open path with no media on it counts as silence.
- What belongs to a seat id, such as a game seat or a pin, does not move to the new tab of a returning person.
- The room is held by one server (ADR 0027), so absences are not shared. A person who returns through another server is sent to the one that holds the room before any seat is compared.
- The phone apps already understand `participantConnectionState` and show it on tiles and in the list of people. They ignore `replacedBy`, so the old tile goes and the new one comes. Their own people count still includes those shown away.

## Alternatives considered

- **Shorten the ping timeout:** rejected. It closes the connection of everyone on a stalled line, and a rejoin costs them more than a wait.
- **Tell the others as soon as the connection closes:** rejected. Every server restart and every change of network would flash a badge on healthy people.
- **Let any tab of the same browser replace the older one:** rejected. Two tabs or devices that are both connected are used on purpose, for a second camera or a room display.
- **End the seat as soon as the others are told:** rejected. A host in a tunnel would lose the room, and a game its player.
- **Let a new presenter push out the share of someone away:** not needed after 15 seconds, and before that it would take the screen from a presenter who is coming back.

## Code

- `packages/sfu/config/classes/Absence.ts`: `Absence`
- `packages/sfu/server/seatAbsence.ts`: `dropSeat`, `watchForSilence`, `tellWhoIsAway`, `tellReturned`
- `packages/sfu/config/classes/Room.ts`: `absences`, `presentCount`, `hasLaterSeatOfSamePerson`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `staleSameIdentitySeats`
- `packages/meeting-core/src/participant-reducer.ts`: `REPLACE_PARTICIPANT`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `applyParticipantConnectionStatus`
- `apps/web/src/app/components/GridLayout.tsx`: `presentingLabel`
- `packages/sfu/test/seat-absence.test.ts`: what the others see after each kind of drop, and who may take a seat
