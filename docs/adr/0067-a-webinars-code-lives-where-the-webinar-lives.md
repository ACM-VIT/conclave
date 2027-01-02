# 0067. A webinar's code lives where the webinar lives, and guesses at it are counted

- Status: Accepted
- Date: 2026-12-29

## Context

A host can set the attendee code in the schedule or in Host controls during the webinar. The second only changed the settings one SFU held in memory. After a forced drain the next SFU read the schedule, found no code or an older one, and let people in without it. The schedule had the reverse problem: an SFU that already had the room copied an edit only on its 10 s tick, so for a moment the next viewer was checked against the old code.

Nothing limited wrong codes either. Hosts pick short codes, and a guess cost one socket. A guest pass is free, so a limit per person alone stops nobody who takes a new pass for each guess. A limit per webinar would let one person lock everybody else out.

## Decision

The code of a scheduled webinar lives in its schedule, wherever the host set it. Host controls commits it there first and changes the room only once that is saved, so the later of two changes wins by revision. Every attendee join reads the schedule and applies it to the room before the code is checked, also on a link the host replaced.

An unscheduled webinar has no schedule, so its code goes in the room's recovery record (ADR 0027), as the same HMAC, and comes back with the call. The room keeps its old code until that record is saved. Another change to the call may write the old code over it in between, so the room saves again until its own record is the newest, and only then uses the new code and tells the host. Codes are saved one after another. A room that closed meanwhile writes nothing more, and an SFU that cannot confirm it has the room refuses the change. Webinar mode and the link do not come back: the old link lets nobody in until the host turns the webinar on again.

A schedule that says it has a code but holds none that can be read gets a code nothing matches, so nobody comes in until the host sets a new one.

Wrong codes are counted per webinar on the SFU that has the room. A person, by account or guest pass, has ten wrong codes and gets one back a minute. Guests also share a hundred per network, with one back every six seconds. While a budget is empty the right code is refused too, since an answer would be a guess. Right codes cost nothing.

## Consequences

- A code set live holds for the rest of the webinar, on every server, and shows in the schedule.
- The host is told when a code cannot be saved, in the schedule or in the recovery record, and the old one stays. A change that also holds something not valid, such as a taken link, changes nothing. A new link in the same change is held for the webinar while its code is being saved, so no other webinar can take it, and lets nobody in until then.
- A guest on the same network as someone guessing hard can be told to wait. Signing in gets past that, because an account only has its own budget. Other networks notice nothing.
- The network is the peer's address, or the last address in `X-Forwarded-For` when the peer is this machine. The proxy in front of the SFU has to add the address it saw, which Caddy does. Without it all guests share one budget.
- An IPv6 network is its first 64 bits, since one household can use any address in them.
- An SFU keeps at most 10,000 budgets and lets go of the one soonest full, so filling the table does not give a guesser a fresh budget. A restart or a move to another SFU starts the counts again.
- The live lock, the attendee cap and the other live settings are still lost with the SFU.

## Alternatives considered

- **Keep every live code in the recovery record:** it would need rules for a schedule edit made in between, and it is gone after seven minutes while a webinar can stay empty for longer.
- **One limit per webinar:** one person could spend it for everybody.
- **A limit per person only:** a fresh guest pass per guess gets around it.
- **Count tries on the socket:** a new socket starts over.

## Code

- `packages/sfu/server/scheduledWebinarScheduler.ts`: `saveLiveWebinarChange`, `applyScheduledRoomControls`
- `packages/sfu/server/controlPlane/webinarCommands.ts`: `saveLiveWebinarSettings`
- `packages/sfu/server/socket/handlers/webinarHandlers.ts`: `commitChange`
- `packages/sfu/server/rooms.ts`: `saveBeforePublishing`
- `packages/sfu/server/webinar.ts`: `UNREADABLE_INVITE_CODE_HASH`, `unscheduledCodeOf`, `holdWebinarLinkSlug`
- `packages/sfu/server/webinarCodeGuesses.ts`: `createWebinarCodeGuesses`, `networkOf`
- `packages/sfu/server/apps/authority/rate.ts`: `RateBuckets`
- `packages/sfu/test/webinar-code-kept.test.ts`, `packages/sfu/test/webinar-code-guesses.test.ts`
