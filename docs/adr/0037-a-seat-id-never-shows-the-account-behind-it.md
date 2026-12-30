# 0037. A seat ID never shows the account behind it

- Status: Accepted
- Date: 2026-12-23

## Context

Every participant's device receives the seat ID of everyone else, in the join answer, media, chat, reactions, games, shared app documents, live notes and host events. The seat ID of a signed-in person was their email address and the tab's session ID, so joining a meeting, even as a guest, gave away the address of everyone who was signed in.

The address is still the right key inside the server. Bookings, host grants, blocks, admissions and the recovery ledger are stored by it, and a host may type one to let someone in.

## Decision

The SFU alone turns an account into the ID others see: `person_` and 128 bits of an HMAC over the tenant, the room and the lowercased address, keyed by a key derived from `SFU_SECRET`. The seat ID is that key, `#` and the session ID. Maps and stored records inside the server keep the address, and `Room.publicUserKey` and `Room.namedUserKey` are the only way out and back in.

The web app signs the same ID into the join token so that a client knows its own seat before it joins. The SFU ignores that claim for an account and derives the ID again from the verified address and the room it resolved.

Only the SFU says which room that is. A webinar attendee asks for a link, not a room, so the join route tells the SFU the join mode, and takes the room for the ID from the same routing answer that names the server. The routing endpoints and the join resolve the link with one function. A scheduled webinar's link leads to its own room also when another room has bound the same code, for example before the scheduler ran after a restart. A routing answer without a room is treated as no answer.

A name that holds an email address is never shown to others. That person is "Participant", or "Host" on a public page.

A name is checked before it is cut to a length, because the first 40 characters of a long address no longer look like one. Clients therefore leave text that holds an address whole, and the SFU, which knows the address and the full name of a signed-in account, refuses a name that is either of them cut short. A name shorter than the cut, such as "Ada" for ada@example.com, stays allowed.

## Consequences

- No client can choose, guess or reverse an ID, and nothing stored has to change: both SFUs of a deployment derive the same ID from the same secret, also after a restart.
- The ID differs between rooms. Two meetings cannot be compared to find the same person, and nobody can ask a room of their own which ID an address has elsewhere. A client cannot remember a person across meetings by ID.
- A host who allows or blocks a typed address learns which ID it has in that room, because the answer has to show the new entry. The host knew the address already.
- An ID the room has never seen is refused in a host command, not stored.
- A meeting can turn an ID back into an account for everyone it still holds something for (a seat, a request, a decision, host rights) and for the last 5,000 other accounts it saw (`SFU_LOBBY_DECISION_RECORD_LIMIT`). An older visitor's ID works again when they come back, since it is derived, not drawn.
- Changing `SFU_SECRET` changes every ID. It also ends every join token, so nobody keeps an old ID.
- Private messages can no longer be addressed by the first part of an email address, only by name or ID.
- Any new payload that needs a person must take the seat ID or `Room.publicUserKey`. `meeting-privacy.test.ts` records everything six clients receive and fails on another person's address in plain text, URL encoding, base64 or nested JSON.

## Alternatives considered

- **A plain hash of the address:** anyone can hash a list of addresses and compare.
- **One ID per account across the deployment:** any host could look up the ID of a typed address in their own room and recognise that person in every other meeting.
- **A random ID per seat:** both SFUs of a handover and every tab of a person would have to agree on it, so it would have to be stored and replicated for no added privacy.
- **Hiding the address in clients only:** the address would still reach every device.

## Code

- `packages/meeting-core/src/meeting-identity.server.ts`: `publicUserKey`, `isAccountKey`, `isPersonKey`
- `packages/meeting-core/src/public-name.ts`: `publicName`, `holdsEmailAddress`, `cutName`
- `packages/sfu/server/identity.ts`: `userKeyShownIn`, `seatIdOf`, `normalizeDisplayName`
- `packages/sfu/config/classes/Room.ts`: `publicUserKey`, `namedUserKey`, `lastNameOf`
- `packages/sfu/server/admin/controlPlane.ts`: `resolveUserKeys`, `toAccessLists`
- `packages/sfu/server/scheduledWebinarScheduler.ts`: `attendeeRoomIdOf`
- `apps/web/src/app/api/sfu/join/route.ts`: `publicUserKey`
- `packages/meeting-core/src/room-entry.ts`: `roomEntrySchema`
- `apps/conclave-skip/Sources/Conclave/Core/Session/MeetingSessionPolicies.swift`: `JoinIdentityPolicy`
- `packages/sfu/test/meeting-privacy.test.ts`, `packages/sfu/test/meeting-rights.test.ts`, `packages/sfu/test/public-booking-privacy.test.ts`
