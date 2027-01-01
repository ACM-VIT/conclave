# 0111. A webinar that is off has no audience, and viewers get only what they are shown

- Status: Accepted
- Date: 2027-01-02

## Context

Turning Webinar mode off only stopped new viewers. Everybody already watching kept seeing and hearing a meeting the host now believed was private. A scheduled webinar forgot the switch with the server, so the next one opened the doors again.

Turning it off also dropped the link. Turning it on made another one, and people holding the first waited on "Starting soon" for good.

The server sent viewers the chat of the people on stage, apps, games and AI settings. The page hid them, but the browser had them.

Viewers joined before the page had read the name they typed, so the host saw "Guest", and other viewers saw the internal id that stood in for the missing name.

"Public access" was stored and sent around, and nothing ever read it. It once decided whether a link without a code worked. Since PR #370 a code that is set is always asked for.

## Decision

**Off puts the audience out.** The server turns the mode off in the room, removes every viewer's seat and media, and only then tells the host. Saving comes after that, so a store that fails cannot keep viewers in. Viewers get the same `roomEnded` message as when a host ends the call, which the phones already understand. The room remembers whom it put out until the webinar is on again, so a viewer who was reconnecting at that moment also reads that it ended. Everybody else with the link waits and goes in when it starts.

**The switch of a scheduled webinar lives in its schedule** as `isTurnedOff`, like its code (ADR 0067). Another server that takes the room over keeps it off, and a join that was already on its way is checked against it. Cancelling or deleting the schedule puts the audience out the same way.

**Somebody brought on stage stays.** They may rejoin after the mode is off only while they still hold a seat on stage. An invite alone does not count then, because an old one would otherwise get past an ordinary meeting's lock or code.

**The link stays with the room** until the host presses "Replace link". The server sends it with the settings, so a reloaded page shows it again.

**A missing name gets its words in one place**, where the server works out who is joining: a guest without a name is "Guest". The page waits for the stored name before it joins by itself.

**"Public access" is gone from the web.** The field stays in the messages because the phones decode it.

**Viewers can see polls and vote**, in a webinar only. They see totals once the host shares them, as members do, and never who voted for what. Votes still need an account or a verified guest pass.

**What only the stage sees goes to a channel only the stage is in.** Chat, reactions to messages, assistant messages, app contents and cursors, games and AI settings go there. A seat joins or leaves that channel when it joins the room, so a viewer brought on stage gets it from then on. Viewers hear messages read aloud, so they get a spoken message with what is needed to play it and nothing else.

**A speaker keeps the viewers' picture for three seconds**, unless they mute or leave. The loudest microphone was asked every 350 ms, and each change closes one camera and waits for the first frame of the next. With two people talking, 29 of 40 seconds had no picture.

## Consequences

- A new event for the people on stage must go to `stageChannelOf`. Sent to the room's own channel it reaches every viewer.
- If saving "off" fails, the audience is out and the host reads that it could not be saved. Another server could then open the scheduled webinar again.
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
- **Filter each event per viewer:** every sender would have to remember it, and it costs a loop over the audience per message.
- **Keep the old picture until the next camera has a frame:** it would close the last gap, but without the hold the picture would still jump several times a second. It can be added on top.

## Code

- `packages/sfu/server/webinarAudience.ts`: `putOutAudienceOfStoppedWebinar`, `webinarEndedFor`
- `packages/sfu/server/socket/handlers/webinarHandlers.ts`: `turnOff`, `saveMode`
- `packages/sfu/server/controlPlane/webinarCommands.ts`: `setWebinarTurnedOff`
- `packages/sfu/server/scheduledWebinarScheduler.ts`: `saveLiveWebinarMode`, `notifyRoomConfig`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `refuseWebinarNotLive`, `isWebinarPromotedJoin`
- `packages/sfu/server/socket/stageChannel.ts`: `isOnStage`, `stageChannelOf`
- `packages/sfu/server/socket/handlers/chatHandlers.ts`: `spokenPartOf`
- `packages/sfu/server/identity.ts`, `packages/meeting-core/src/public-name.ts`: `UNNAMED_GUEST`
- `packages/apps-sdk/src/apps/polls/server/index.ts`: `canView`, `vote`
- `packages/sfu/config/classes/Room.ts`: `isHoldingWebinarSpeaker`
- `packages/sfu/test/webinar-turned-off.test.ts`, `packages/sfu/test/webinar-stage-chat.test.ts`, `packages/sfu/test/webinar-audience-names.test.ts`, `packages/sfu/test/webinar-program-feed.test.ts`
