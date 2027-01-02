# 0112. A host stays in charge of the meeting

- Status: Accepted
- Date: 2027-01-02

## Context

A teacher ran a class of seven in a test call (user sweep, January 2027). Turning the lock off left everyone who had already knocked on "Asking to join" while newcomers walked in, because the lock was only read when a join arrived. A student who had been made host could remove the teacher, and nobody could take host away from that student again. Nothing stopped a participant from sharing their screen. Somebody the teacher had removed knocked again a second later. ADR 0027 says who may enter and who hosts; this record says what a host's own switches and buttons must do to the people already there.

## Decision

- **Opening the meeting asks everyone waiting to join again.** When the lock goes off, or guests are allowed again, each waiting request that a fresh join would not leave waiting gets `joinApproved` and joins through every check a newcomer meets. No admission is recorded for it. A person who needs to be let in again keeps waiting, and so does a guest while guests are blocked.
- **One person is in charge, and no other host can remove or demote them.** `Room.keyInCharge` names them, and the answer does not depend on who is connected: the owner of the meeting's code (`ownerEmail`), also before they have joined, or the primary host when a guest made the code and it has no owner. A kick, a block, a revoked admission and a redirect from anyone else are refused when they reach that person, and "reach" means every key the action itself would touch: an old app's tab that shows the same guest pass counts, because removing that tab removes them. `demoteHost` is refused too. Muting them is not. Turning away an old tab of theirs at the door refuses that request and records nothing against the person. Handing the meeting over (`admin:transferHost`) is theirs alone, also while they are away. A host by configuration (`isSuperAdminClient`) is not held back by any of this, except that even they cannot demote the person in charge.
- **Leaving does not end being in charge.** When the last host leaves, somebody who is still there hosts (`ensureHost`) and can run the meeting, but cannot hand it over or keep the person in charge out, and that person hosts again when they come back. Somebody else becomes the person in charge only when:
  - the meeting has no owner and the person in charge, or a host by configuration, hands it over;
  - the meeting has no owner and a host by configuration or an operator removes the person in charge. Nobody is in charge then, any host may hand the meeting to someone, and the next person made a host is in charge;
  - the call was lost in a restart and nobody from it came back in time (`endLostCall`), or the meeting ended. Whoever opens the next meeting under a code without an owner is in charge of it.
- **Any other host can be made a participant again, by any host but themselves.** Hosts can already remove each other, so a narrower rule for the smaller step would only push people to the larger one. The person keeps their admission. In the same turn the server takes their host commands, the lobby and, through `closeMediaNotAllowed`, the microphone or camera that the meeting's settings do not allow participants. A voice assistant they started leaves, because only a host has the button that stops it.
- **Sharing a screen is the third thing a host can turn off for participants**, next to unmuting and turning on video, and it works like those two: on by default, never for hosts, and checked when a share starts and again once the server has made its producer. Turning it off stops a participant's running share. It wins over every other reason a share could be refused or allowed, so the button names the host and not whoever is presenting, nor audio-only mode. A share that has to be sent again after the connection was replaced is refused with the code `TURNED_OFF_BY_HOST`, and the browser stops capturing the screen.
- **"Remove" on the web also keeps the person out.** It sends `kickUser` with `keepOut`, which blocks the person instead of only ending their admission, so they cannot knock. A block is the one mark that nothing but a host's decision about that person clears: not the lock, not "no guests", not an invite code or a pass. Hosts see who is kept out under "Removed" at the end of the participants list and can let them back in, which admits them. A guest the room cannot admit from a distance (`canGrantTo`, answered with the code `HAS_TO_ASK_TO_JOIN`) is only unblocked and knocks. After any other refusal the person stays out and the host is told why. The phones' "Remove" does not send the flag, because their dialog says the person can join again unless blocked and offers "Remove and Block" beside it.
- **When the last host leaves, a person with an account hosts before a guest does**, in the order they came. An account can be told from another and is the same one when its person comes back. A guest still hosts when only guests are left, because a meeting without a host ends.

## Consequences

- `adminUsersChanged` carries `ownerUserIds`, so a client can leave out the buttons the server would refuse.
- A scheduled webinar's host or co-host who is demoted hosts again when they come back, because the booking says so.
- Whoever a host only turned away at the door may ask again: three times, then once every two minutes (`mayAskAgain`).
- A guest who clears their cookies is a new guest and can knock again. Nothing here tells them apart.
- Blocks are not in the recovery record, only removals are. After a restart of the call server a removed person can knock again, and is still not let in without a host.
- A lock turned back on before such a person has joined catches them: they wait again, like anyone who arrives then.
- A person whose meeting code is missing or out of date is told so when they join again. They are not let in, and they no longer sit in a queue that could not let them in either.
- A second host who presses Admit at that moment gets the answer for a request that is gone.

## Alternatives considered

- **Admit everyone who waits, as "Admit all" does:** it records a decision per person, which would carry the guest past a later "no guests" and past the invite code of a host who only meant to open the door.
- **Protect whoever opened a guest's meeting for good:** the opener may hand the meeting over, and then the next person has to be able to run it.

## Code

- `packages/sfu/config/classes/Room.ts`: `takeRequestsNeedingNoHost`, `keyInCharge`, `isInCharge`, `getOwnerUserIds`
- `packages/sfu/server/admin/controlPlane.ts`: `askWaitingToJoinNow`, `applyRoomPolicyUpdate`, `takeHostAway`, `closeMediaNotAllowed`, `promoteNextAdmin`
- `packages/sfu/server/socket/handlers/adminHandlers.ts`: `answersToNobody`, `reachesTheOwner`, `demoteHost`, `kickUser`
- `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `getParticipantMediaActivationError`, `refusedByPolicy`
- `apps/web/src/app/components/ParticipantsPanel.tsx`: `HostChange`
- `apps/web/src/app/hooks/useRemovedPeople.ts`, `apps/web/src/app/lib/admissions.ts`: `letBackIn`
- `apps/web/src/app/components/controls-config.ts`: `isScreenShareDisabledByHost`
- `packages/sfu/test/meeting-rights.test.ts`: "leaves the owner in the meeting and a host, whatever another host sends"
- `packages/sfu/test/knock-by-default.test.ts`: "people who wait when a host opens the meeting"
