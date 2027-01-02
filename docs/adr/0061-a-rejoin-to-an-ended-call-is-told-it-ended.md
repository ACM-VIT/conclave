# 0061. A rejoin to an ended call is told it ended

- Status: Accepted
- Date: 2026-12-25

## Context

When a call is ended for everyone, the SFU sends `roomEnded` and then cuts every socket. The host path waited 400 ms in between, on the belief that a slow link could lose the message to the cut. It cannot. Socket.IO queues the cut behind the message, and the kernel keeps sending what is queued after the socket closes. A Chrome guest on an 8 kbps link, on a link losing 30% of its packets and behind a 45 s outage saw the ended screen every time. The operator path never waited, and did no worse on a slow link, on a lossy link or over long polling.

What lost the ended screen was a connection that broke by itself around the end. The web app then rejoined. The SFU refused the token it held, the app took that for a stale token and asked for a new one, and a tab that was in a call gets a token that may open its code. So the SFU opened the ended code again, with that one person in it. A host's first token can do the same.

The phone app 1.0.11 has no handler for `roomEnded`. It only knows `roomClosed`, which the SFU no longer sent, so after the cut it tried to reconnect until it gave up.

## Decision

- The SFU remembers the ownership generation (ADR 0027) under which the meeting at a code ended. A join with a recovery pass from that generation or an earlier one is refused, whatever its token may open. The room's id is not enough: a call that moved to another SFU has a new room, and its earlier passes are still good. The time of the pass is not enough either, because the clocks of two SFUs differ. The apps drop the pass when they learn of the end, so a person who opens the code again on purpose sends none.
- A room records its first ending once. The notice and ownership generation stay with the room during the goodbye period. The SFU indexes the same ending by channel and, for a webinar, by viewer link. The index keeps at most 1,024 endings for up to the lifetime of a recovery pass. It drops the oldest entry when full.
- Publishing a new room clears the channel's old ending and its viewer link. A different room that claims the viewer link clears the link's old ending. When the code was reopened on another SFU, the recovery ledger names the generation of the last call that ran, and a newer one supersedes the old ending. An attempt that claimed the code but failed to open a call does not count.
- A join reads the ending again after waiting for ownership or booking and before creating or seating anyone. A fresh host can open the code once the ended room closes. A recovery pass issued under that ending's generation or an earlier one cannot reopen it.
- A join refused because the meeting ended carries the missed notice as `roomEnded`, with the message and who ended it. The web app uses the same ended screen when a guest was waiting, was just admitted, or was reconnecting. It asks for a media rating only if the guest was in the call.
- Hosts, operators, and the server end calls through `endRoomForEveryone`. Repeating the action preserves the first notice and scheduled close. Seated clients get `roomClosed` just before the cut, for 1.0.11. People waiting to be let in get both events at once and the room disconnects anyone still waiting when it closes. Closing the room cancels its scheduled close.
- No client acknowledges `roomEnded`. Current apps hang up when it arrives, and that is the acknowledgement. The 400 ms (`LEAVE_ON_THEIR_OWN_MS`) stays only as the limit for clients that do not hang up, and leaves room for the host's own answer, which waits for the shared store.

## Consequences

- The ended screen no longer depends on the socket surviving the end.
- A web app that was never in the meeting is refused as before, with the same text.
- The goodbye index is local to the SFU and lives in memory. When the index no longer has the notice, the recovery ledger still decides which passes the next call accepts.
- The phone apps recognise the end by the notice in the refusal when they rejoin. Until ADR 0111 they went by its text, so an operator's own message or a webinar audience link did not match, and they retried until they gave up.

## Alternatives considered

- **Acknowledge `roomEnded`, then cut, with a longer limit:** rejected. It cannot help the case that failed, because a broken socket never acknowledges. On a slow link it changes nothing, and it would keep 1.0.11 in an ended call for the whole limit.
- **Let the web app decide from the refusal's text:** rejected. The text can be anything the host or operator wrote.
- **Never give a tab that was in a call the right to reopen it:** rejected. That right is what brings a call back after the SFU loses it.

## Code

- `packages/sfu/server/endRoom.ts`: `endRoomForEveryone`
- `packages/sfu/server/roomEndings.ts`: bounded goodbye index
- `packages/sfu/server/socket/handlers/adminHandlers.ts`: `LEAVE_ON_THEIR_OWN_MS`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `endedRefusal`
- `packages/sfu/server/roomRecoveryPass.ts`: `isRecoveryPassUpTo`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `finishRoomEnded`, `MeetingEndedError`
- `packages/sfu/test/end-room.test.ts`, `apps/web/test/rejoin-after-end.test.tsx`
