# 0111. A webinar that is off has no audience, and viewers get only what they are shown

- Status: Accepted
- Date: 2027-01-02

## Context

Turning Webinar mode off only stopped new viewers. Everybody already watching kept seeing and hearing a meeting the host now believed was private. A scheduled webinar forgot the switch with the server, so the next one opened the doors again.

Turning it off also dropped the link. Turning it on made another one, and people holding the first waited on "Starting soon" for good.

The server sent viewers the chat of the people on stage, apps, games and AI settings. The page hid them, but the browser had them.

Viewers joined before the page had read the name they typed, so the host saw "Guest", and other viewers saw the internal id that stood in for the missing name.

Several writers changed the mode. A change applied it before and after its save, so two hosts saving at once could bring back a webinar one of them had turned off, or turn it off and leave its viewers in. A new code was saved after the doors were already open. A scheduled webinar that ended stayed on, and its audience kept watching.

"Public access" was stored and sent around, and nothing ever read it. It once decided whether a link without a code worked. Since PR #370 a code that is set is always asked for.

## Decision

**Off puts the audience out.** The server turns the mode off in the room, removes every viewer's seat and media, and only then tells the host. Saving comes after that, so a store that fails cannot keep viewers in. Viewers get the same `roomEnded` message as when a host ends the call, which the phones already understand. Everybody else with the link waits and goes in when it starts.

**The server remembers whom it put out**, by tenant, link and seat, for as long as a recovery pass lives. A viewer who was reconnecting at that moment reads that it ended, also when the schedule is gone and the link leads nowhere. Every successful On forgets them. The phones end the call on that answer when they rejoin. A first visit still reads "Starting soon" there, because the host may turn it on again.

**The mode has one writer**, `webinarMode.ts`. Off counts from the press. Everything else takes effect once it is saved, and changes to one room are saved one after another in the order they were pressed. The room then follows what was saved and never what one request asked for. While an Off is being saved nothing can open the room. Who is no longer a host when their turn comes still gets their Off, and nothing else they asked for. The same holds for who stops being a host while their change is being saved. A code that is already saved stays, and a schedule that was saved as on is saved as off again before anybody gets in.

**All settings of a change are saved together.** A scheduled webinar's mode and code are one write to its schedule, and nobody gets in before it is done. If it fails, nothing has changed, except that an Off keeps the room closed.

**The switch of a scheduled webinar lives in its schedule** as `isTurnedOff`, like its code (ADR 0067). Another server that takes the room over keeps it off, and a join that was already on its way is checked against it.

**A schedule that is over is off.** Ended, cancelled, deleted or 30 minutes past its planned end, it puts the audience out the same way and cannot be turned on again. The people on stage stay in the meeting.

**Somebody brought on stage stays.** They may rejoin after the mode is off only while they still hold a seat on stage. An invite alone does not count then, because an old one would otherwise get past an ordinary meeting's lock or code.

**The link stays with the room** until the host presses "Replace link". The server sends it to the hosts with the settings, so a reloaded page shows it again. Viewers and other speakers do not get it, since "Replace link" is there to keep a link from people who have it. A speaker sent back to the audience gets it, as it is their way in.

**A missing name gets its words in one place**, where the server works out who is joining: a guest without a name is "Guest". The page waits for the stored name before it joins by itself.

**"Public access" is gone from the web.** The field stays in the messages because the phones decode it.

**Viewers can see polls and vote**, in a webinar only. They see totals once the host shares them, as members do, and never who voted for what. Votes still need an account or a verified guest pass.

**What only the stage sees goes to a channel only the stage is in.** Chat, reactions to messages, assistant messages, app contents and cursors, games and AI settings go there. A seat joins or leaves that channel when it joins the room, so a viewer brought on stage gets it from then on. An app's document and cursors are also there to ask for, so the server checks for a seat on stage before it reads them and again before it answers. Viewers hear messages read aloud, so they get a spoken message with what is needed to play it and nothing else.

**The stage channel has a name no room can have.** Hosts choose room ids, and the first name was the room's channel with "#stage" after it, which was also the channel of a room called "demo#stage". A room's channel always contains ":". The stage's is "stage/" and the room's channel in base64url, which never does. It is encoded from UTF-16, because two ids that differ only in a broken surrogate become the same text in UTF-8.

**Viewers see that a browser is shared, and no address that controls it.** The old shared browser's address lets anybody who opens it take control.

**An open panel never covers the viewer's bar.** Its width is kept free inside the element that goes full screen, because the browser ignores that element's own margin. The bar is laid out by its own width and not the screen's.

**A speaker keeps the viewers' picture for three seconds**, unless they mute or leave. The loudest microphone was asked every 350 ms, and each change closes one camera and waits for the first frame of the next. With two people talking, 29 of 40 seconds had no picture.

## Consequences

- A new event for the people on stage must go to `stageChannelOf`. Sent to the room's own channel it reaches every viewer.
- If saving "off" fails, the audience is out and the host reads "Couldn't save, try again." This server keeps the webinar closed. Until the host tries again the schedule still says on, so a restart or another server would open it.
- A webinar that runs more than 30 minutes past its planned end loses its viewers.
- Viewers still learn which app is open, and they get emoji reactions and raised hands.
- The text of a message read aloud reaches viewers, since they hear it.
- "Stop new attendees", a new code and a replaced link leave the people already watching where they are. After "Replace link" a viewer whose connection drops cannot come back with the old one.
- An unscheduled webinar still does not bring its mode or link to another server (ADR 0067).
- A change of speaker still leaves about 0.2 s without a picture.
- The phones still show "Public access", and they have no polls.

## Alternatives considered

- **Tell viewers' pages to leave:** the server would depend on the browser of somebody the host wants out.
- **Turn viewers into members, or hold them on "Starting soon":** the host never let them into the meeting, and a waiting page does not say that it is over.
- **Enforce "Public access":** no rule for it is written down, and it would lock out people with the link for hosts who never touched it.
- **Check the newest settings again after each save:** every new path would need the same check, and the two that had none were the fault.
- **Hide the link in the page:** the browser would still have it.
- **Filter each event per viewer:** every sender would have to remember it, and it costs a loop over the audience per message.
- **Keep the old picture until the next camera has a frame:** it would close the last gap, but without the hold the picture would still jump several times a second. It can be added on top.

## Code

- `packages/sfu/server/webinarMode.ts`: `settleWebinarMode`, `closeWebinar`, `inWebinarTurn`
- `packages/sfu/server/webinarAudience.ts`: `settleWebinarAudience`, `viewerKeyOf`
- `packages/sfu/server/roomEndings.ts`: `PutOutViewers`
- `packages/sfu/server/socket/handlers/webinarHandlers.ts`: `commitChange`, `applySettings`
- `packages/sfu/server/controlPlane/webinarCommands.ts`: `saveLiveWebinarSettings`
- `packages/sfu/server/scheduledWebinarScheduler.ts`: `changeWebinarRoom`, `isOnInSchedule`, `notifyRoomConfig`
- `packages/sfu/server/webinarNotifications.ts`: `emitWebinarConfigChanged`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `refuseWebinarNotLive`, `isWebinarPromotedJoin`
- `packages/sfu/server/socket/stageChannel.ts`: `isOnStage`, `stageChannelOf`
- `packages/sfu/server/socket/handlers/appsHandlers.ts`: `inScope`
- `packages/sfu/server/socket/handlers/sharedBrowserHandlers.ts`: `withoutAddresses`
- `packages/sfu/server/socket/handlers/chatHandlers.ts`: `spokenPartOf`
- `packages/sfu/server/identity.ts`, `packages/meeting-core/src/public-name.ts`: `UNNAMED_GUEST`
- `packages/apps-sdk/src/apps/polls/server/index.ts`: `canView`, `vote`
- `packages/sfu/config/classes/Room.ts`: `isHoldingWebinarSpeaker`
- `apps/web/src/app/components/WebinarViewer.tsx`: `WebinarView`
- `apps/conclave-skip/Sources/Conclave/Core/Session/MeetingErrorClassifier.swift`: how a `JoinRefusal` with an `endNotice` is read
- `packages/sfu/test/webinar-turned-off.test.ts`, `packages/sfu/test/webinar-stage-apps.test.ts`, `packages/sfu/test/webinar-stage-chat.test.ts`, `packages/sfu/test/webinar-audience-names.test.ts`, `packages/sfu/test/webinar-program-feed.test.ts`
