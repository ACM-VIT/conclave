# 0112. A host stays in charge of the meeting

- Status: Accepted
- Date: 2027-01-02

## Context

A teacher ran a class of seven in a test call (user sweep, January 2027). Turning the lock off left everyone who had already knocked on "Asking to join" while newcomers walked in, because the lock was only read when a join arrived. ADR 0027 says who may enter and who hosts; this record says what a host's own switches and buttons must do to the people already there.

## Decision

- **Opening the meeting asks everyone waiting to join again.** When the lock goes off, or guests are allowed again, each waiting request that a fresh join would not leave waiting gets `joinApproved` and joins through every check a newcomer meets. No admission is recorded for it. A person who needs to be let in again keeps waiting, and so does a guest while guests are blocked.

## Consequences

- A lock turned back on before such a person has joined catches them: they wait again, like anyone who arrives then.
- A person whose meeting code is missing or out of date is told so when they join again. They are not let in, and they no longer sit in a queue that could not let them in either.
- A second host who presses Admit at that moment gets the answer for a request that is gone.

## Alternatives considered

- **Admit everyone who waits, as "Admit all" does:** it records a decision per person, which would carry the guest past a later "no guests" and past the invite code of a host who only meant to open the door.

## Code

- `packages/sfu/config/classes/Room.ts`: `takeRequestsNeedingNoHost`
- `packages/sfu/server/admin/controlPlane.ts`: `askWaitingToJoinNow`, `applyRoomPolicyUpdate`
- `packages/sfu/test/knock-by-default.test.ts`: "people who wait when a host opens the meeting"
