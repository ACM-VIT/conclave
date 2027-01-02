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

Two things can fail on their own: the signalling **line** and the **media**. One record per seat holds both: `LostLine`, in `Room.lostLines`. It starts when the line is in question and ends with the next packet. A seat with no record is present.

- `isClosed` is the line: the connection is gone.
- `isAway` is the media: nothing arrives, so the person can be neither heard nor seen. This is what the others are shown.

Everything else follows from these two. A seat is without its person, `isAbsent`, when either holds. The record also owns the timers, so they end with it.

1. **Silence is judged on media, not on the heartbeat alone.** The server pings every 5 seconds instead of every 25. From the ping or from the closed connection on, it reads the bytes received on the seat's transports: once after a second, so packets on their way do not count, and then every three seconds. Bytes that grow mean the person is heard.
2. **The others are told after 4 seconds of silence.** A drop that heals sooner shows nothing. This makes the notice safe to send again: somebody who can be heard is never shown away. Somebody who joins meanwhile is told after their own join is answered, because the answer resets what a client knows about everyone.
3. **The server keeps listening while somebody is away**, every second. Media that comes back before the signalling does takes the notice away and lets the shared screen go on.
4. **After 15 seconds of silence the server stops waiting** where waiting costs others something: a shared screen blocks the next presenter, and a second seat of the same person shows them twice. It then closes the line itself, if it is still open, and ends the share. A presenter with a stalled line and one with a closed line are so the same case: the client joins again and shares again without a click if the screen is free, and says so if somebody else took it. Until then the label on the shared picture says that the presenter is reconnecting.
5. **A seat with a closed line ends 120 seconds after the person was last heard.**
6. **A person who comes back takes their absent seat.** The join ends every absent seat of the same person: the same account key, or for a guest a key bound to the same pass, proven by a token for this room. A name proves nothing, and neither does a link the server could not record. A seat that is not absent is another device and stays, unless the person moves it ([ADR 0115](0115-opening-a-call-twice-asks-before-you-are-in-it-twice.md)).
7. **A return can be faster than the server's notice.** The old seat is then shown away like any other, and passes to the later seat of the same person after the 15 seconds. A device that only stalls for a few seconds is never ended for a second one.
8. **A viewer never takes or ends a seat on stage.** Somebody who opens the viewer page after their stage tab fell silent is a viewer next to a dropped speaker, and the speaker's seat waits as usual.
9. **Every seat that passes on does so in one way**, `vacateSeat`: captions move to the new seat, and `userLeft` names it in `replacedBy`. Clients go by that id and never by the name, because two guests may share a name. The web swaps the tile where it stands, with no sound and no second tile.
10. **Kept seats are not people.** The join card and the count over the list of people leave out everyone shown away. Their row stays in the list, marked, so that a host can still remove them. A new host is chosen from those present first.
11. **Viewers of a webinar are told about people on stage**, whom they see, and nobody is told about a viewer.

A line the server closes is closed on the transport level. The client then joins again by itself. A Socket.IO disconnect would tell it the call is over.

## Consequences

- The ping interval is `SFU_SOCKET_PING_INTERVAL_MS`, now 5000 by default. A call of 50 people costs about 8 more pings a second.
- A laptop that loses power is shown away after 4 to 9 seconds.
- A person who returns in a new tab before the server noticed the loss is seen twice for up to 20 seconds, the old tile marked as reconnecting. The price of never ending a healthy device.
- Someone with microphone and camera off in a silent call sends almost no media. If their signalling also stalls they are shown away although they can hear, and the mark may come and go. Nothing they do in the meeting would reach the others then either.
- STUN checks are not in the byte counts of mediasoup, so an open path with no media on it counts as silence.
- What a game or a pin keeps under a seat id does not move to the new tab of a returning person. Each game holds the ids of its players in its own state.
- The room is held by one server (ADR 0027), so these records are not shared. A person who returns through another server is sent to the one that holds the room before any seat is compared.
- The phone apps show `participantConnectionState` on tiles and in the list of people. A notice that arrives while they join waits for the list of people it belongs to. They ignore `replacedBy`, so the old tile goes and the new one comes. The count over their list of people and the one on the room button leave out those shown away, like the list on the web.

## Alternatives considered

- **Shorten the ping timeout:** rejected. It closes the connection of everyone on a stalled line, and a rejoin costs them more than a wait.
- **Tell the others as soon as the connection closes:** rejected. Every server restart and every change of network would flash a badge on healthy people.
- **Let any tab of the same browser replace the older one:** rejected. Two tabs or devices that are both connected are used on purpose, for a second camera or a room display.
- **End the seat as soon as the others are told:** rejected. A host in a tunnel would lose the room, and a game its player.
- **Let a new presenter push out the share of someone away:** not needed after 15 seconds, and before that it would take the screen from a presenter who is coming back.
- **End a silent seat at once when the same person sits in a later one:** rejected. A phone that stalls for a few seconds next to a laptop of the same person would be thrown out.
- **Keep the line open and only end the share:** rejected. The presenter's own page would believe it is still sharing, and the two kinds of drop would need two ways back.

## Code

- `packages/sfu/config/classes/LostLine.ts`: `LostLine`
- `packages/sfu/server/seatAbsence.ts`: `watchLine`, `dropSeat`, `listen`, `stopWaiting`, `tellWhoIsAway`, `tellReturned`
- `packages/sfu/config/classes/Room.ts`: `lostLines`, `isAbsent`, `countOthersPresent`, `laterSeatOfSamePerson`
- `packages/sfu/server/admin/controlPlane.ts`: `vacateSeat`, `tellWhoLeft`, `promoteNextAdmin`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `staleSameIdentitySeats`
- `packages/meeting-core/src/participant-reducer.ts`: `REPLACE_PARTICIPANT`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `applyParticipantConnectionStatus`
- `apps/web/src/app/lib/meeting-announcements.ts`: `diffRoster`
- `apps/web/src/app/components/GridLayout.tsx`: `presentingLabel`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `PendingPreAckRosterEvent`
- `packages/sfu/test/seat-absence.test.ts`: what the others see after each kind of drop, and who may take a seat
