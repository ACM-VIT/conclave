# 0100. A mute is decided on the device and the server is brought to it

- Status: Accepted
- Date: 2027-01-02

## Context

Muting stopped the sound on the device and asked the call server to pause the microphone. If the server did not confirm within 5 seconds, the web client undid the mute: the microphone went live again and the button said so. Real calls showed three results (the first two are in the 2027-01 user sweep, findings web-survive 1 and 2):

- The line to the server stalled for 7 seconds and then delivered everything late. The client had given up and gone live, the late mute reached the server, and the person talked to nobody while their button said they were heard.
- The line was down. The person had muted, and the microphone opened again by itself, during the outage or at the reconnect.
- A mute pressed while the client was reconnecting failed at once, because there was no connection, and was undone.

An answer that did not come says nothing about what the server did. The request is usually still on its way. A rollback picks one of the two possible states by guessing, and for a mute the wrong guess sends a person's voice without their consent.

## Decision

The choice in the device reducer ([ADR 0026](0026-join-card-hands-live-media-to-the-in-call-device-reducer.md)) is the truth. The server is brought to it, and never the other way round.

1. A mute stops the sound on the device at once. Nothing undoes it except the person. The client has no rollback, and a mute shows no error.
2. `sendMicrophoneChoice` is the one sender for both directions. It holds a claim ([ADR 0031](0031-a-late-device-result-writes-only-while-its-claim-is-current.md)). While the claim is current, a request without an answer is sent again on the same connection. A newer press makes the claim stale and ends the sending, so an older choice is never sent after a newer one.
3. One connection delivers in order, so a late request is always followed by the newer one. The server needs no sequence number.
4. Without a connection nothing is sent. Every rejoin publishes a new producer, and it starts paused or live as the choice says at that moment.
5. When the server answers with a refusal, the producer is closed and a new one is published from the choice. A refused mute is then silent on both sides. A refused unmute fails in that publish, which shows the microphone error.
6. A host can mute a person and not unmute them. `participantMuted` about this person is taken only when it says muted.

## Consequences

- During an outage other people can still see an open microphone for someone who has muted. They hear nothing, and the icon follows when the line is back.
- An unmute without an answer keeps its producer. Before, 4.5 seconds without an answer closed a working producer and published another over the same stalled line.
- The camera needs none of this. Turning it off stops the capture and closes the producer, and nothing turned it on again.
- A host who mutes someone during that person's outage mutes the old seat. The person comes back as their own button says.
- Revisit if a host may unmute people, or if media commands stop sharing one ordered connection.

## Alternatives considered

- **Keep the rollback and send a second request that undoes the late mute:** rejected. Both sides would agree, on the state the person did not choose.
- **A longer wait before the rollback:** rejected. It makes the fault rarer and leaves it in place.
- **Ask the server for its state after a reconnect:** rejected. A rejoin makes a new producer, so there is no older state to read, and the device would have to choose between two truths.

## Code

- `apps/web/src/app/hooks/useMeetMedia.ts`: `sendMicrophoneChoice`, `toggleMute`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `produce`, the `participantMuted` handler
- `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `toggleMute`
- `apps/web/test/in-call-device-intent.test.tsx`: "ADR 0100: a mute stays until the person unmutes"
