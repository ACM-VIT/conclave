# 0104. A takeover names the presenter it replaces

- Status: Accepted
- Date: 2027-01-02

## Context

A room has one presenting slot. Until now a second person could not present: the share button was greyed out, and the SFU answered "Screen is already being shared". Google Meet asks once and then swaps the presenter.

Between the question and the new share the browser shows its own picker, which can stay open for minutes. In that time the presenter can stop, somebody else can start, or a second person can answer the same question. The picker can also be cancelled.

`admin:mediaEnforced` is how a presenter learns that the server ended their share. Until now only a host could cause it, so phones never show its `reason`: they say that a host stopped the share. Telling the two cases apart by the words in `reason` would break with the next change of wording.

## Decision

1. The `produce` of the new screen video carries `takeOverFrom`, the user ID of the presenter the person agreed to replace. The SFU replaces the current share only when that user is still the presenter. Any other share is refused, as before.
2. The first share stops only once the new producer exists, in the same synchronous step that claims the slot. A cancelled picker, a failed capture or a new presenter who has left changes nothing for the first one.
3. The replaced presenter gets the existing `admin:mediaEnforced` with `replacedBy`, the user ID and name of the new presenter. A host who stops a share sends none, so a client says "<name> is presenting now" in the first case and names the host in the second. Everyone else gets the usual `producerClosed` and then `newProducer`.
4. A refused share names who holds the slot in `presenter`, for somebody who was replaced while they were not connected.
5. Once somebody else has the slot, the first share is over for good: the web client stops the capture and says who presents now. Its recovery from a stalled picture, a new transport or a reconnect never asks again. One owner holds the end of a share, and it clears the active share only when that is its own.
6. Anyone who may publish a screen may take over, as in Google Meet. Observers and attendees are refused before this check.

## Consequences

- Of two takeovers at the same time the first wins. The second names somebody who no longer presents, so it is refused and its capture stops.
- A web client clears a closed share 1.5 s late, to bridge a presenter's own reconnect. It must leave the active share alone when that is already someone else's, or the new share vanishes.
- Phones ask the same question and send the same `takeOverFrom`. On an iPhone the system's own broadcast sheet follows the answer, and the presenter keeps the share until that broadcast has started.
- A future host setting that forbids sharing belongs before the slot check, so that a takeover cannot get around it.
- A presenter who was away while somebody else presented and stopped again gets the slot back on return, because it is free and nobody told them otherwise.

## Alternatives considered

- **A separate "stop their share" request before the picker:** rejected. Cancelling the picker would leave the room with no share, and two requests can interleave.
- **A plain `force` flag:** rejected. Two people who both agreed to replace Priya would then replace each other.
- **Naming the producer instead of the person:** rejected. A reconnect or a changed window gives the same presenter a new producer, and the question was about the person.

## Code

- `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `findOtherPresenter`, `takeOverFrom`
- `packages/sfu/server/admin/controlPlane.ts`: `closeClientProducers`, `replacedBy`
- `packages/meeting-core/src/public-name.ts`: `PresenterName`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/MeetingNoticePolicy.swift`: `forEnforcedMedia`
- `apps/web/src/app/hooks/usePresentInstead.ts`: `usePresentInstead`
- `apps/web/src/app/hooks/useOwnScreenShare.ts`: `endTaken`
- `apps/web/src/app/lib/webcam-codec.ts`: `produceScreenShareTrack`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `setActiveScreenShareId`
- `packages/sfu/test/screen-share-takeover.test.ts`: one share is left after a takeover, and after two at once; who presents now is named
- `apps/web/test/screen-share-takeover.test.tsx`: the question, a cancelled picker, the share that stays, and the one that ends for good
