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
2. `sendMicrophoneChoice` is the one sender for both directions. It holds a claim ([ADR 0031](0031-a-late-device-result-writes-only-while-its-claim-is-current.md)). While the claim is current, a request without an answer is sent again on the same connection every 5 seconds. The first answer to any of these requests ends the sending, however late it comes. A newer press makes the claim stale and ends the sending, so an older choice is never sent after a newer one. A second call for the same choice takes over from the first.
3. One connection delivers in order, so a late request is always followed by the newer one. The server needs no sequence number.
4. Without a connection nothing is sent. Every rejoin publishes a new producer, and it starts paused or live as the choice says at that moment. A press can come while the publish waits for its answer, so every microphone publish (the join, the rejoin and the recovery) ends in `applyMicrophoneChoice`: it pauses or resumes the producer on the device and, if the choice has changed, sends it with the one sender.
5. When the server answers with a refusal, the producer is closed and a new one is published from the choice. A refused mute is then silent on both sides. A refused unmute fails in that publish, which shows the microphone error.
6. A host can mute a person and not unmute them. `participantMuted` about this person is taken only when it says muted.
7. A host who mutes someone, or stops their video, may reach a person who is not there. The server cannot tell at that moment: a dead connection counts as open for up to 85 seconds. So the server tells the person and notes it on their seat in the same step (`turnOff`). It also does this when they have published nothing, because they may be joining and about to publish. The note ends only when their connection answers a ping that the server sent after the turn-off. One connection delivers in order, so that answer shows that the message arrived. An answer to an older ping shows nothing: it can be on its way when the line dies. So each note holds the number of the last ping before it (`HostTurnOffs`). A publish shows nothing either: it may have been sent before the turn-off and finish after it. Somebody who turns the device on again and loses the line before the next ping therefore comes back with it off. A rejoin gives the new seat the notes of the old one and tells the person again, before the join waits for anything. A second drop during the join then loses nothing, and the person hears it before the join is answered, so they publish nothing the host turned off. They can turn it on again themselves if the room allows it.
8. During a join, a phone keeps the news about other people until the join is answered and it knows the room. A turn-off of its own person does not wait. It goes at once into the state that a press of the button goes into, and also into a press that waits for the call to open (`pendingEntryMediaIntent`). So the join publishes nothing the host turned off, a device that is starting stops, and the turn-off is still there when the join fails and the next one works.

## Consequences

- During an outage other people can still see an open microphone for someone who has muted. They hear nothing, and the icon follows when the line is back.
- An unmute without an answer keeps its producer. Before, 4.5 seconds without an answer closed a working producer and published another over the same stalled line.
- The camera needs none of this. Turning it off stops the capture and closes the producer, and nothing turned it on again.
- A person whom the host muted during their outage comes back muted, also if they pressed Unmute while they were away. They did not know of the mute, and one more press opens the microphone.
- The note lives in the memory of one server. If the room moves to the other server while the person is away, it is lost and they come back as their own button says. People who were there keep the mute, because it is their own choice by then. Carrying the note would put one more list into the recovery record for three events that must fall into the same seconds.
- A host who stops a screen share during an outage still stops only the old one. The person's client shares again when it is back.
- Revisit if a host may unmute people, or if media commands stop sharing one ordered connection.

## Alternatives considered

- **Keep the rollback and send a second request that undoes the late mute:** rejected. Both sides would agree, on the state the person did not choose.
- **A longer wait before the rollback:** rejected. It makes the fault rarer and leaves it in place.
- **Note a host's mute only when the person's connection is down:** rejected. After a loss of Wi-Fi the server counts the connection as open until the heartbeat fails, and this is the usual case.
- **Keep the notes aside during the join and send them with the answer:** rejected. The line can drop during the join and the notes with it, a mute during the join needs a second list, and a press the person made after they were told would be undone.
- **Pause the returning person's producer on the server:** rejected. Their own button would say live, and the two sides would disagree.
- **Ask the server for its state after a reconnect:** rejected. A rejoin makes a new producer, so there is no older state to read, and the device would have to choose between two truths.

## Code

- `apps/web/src/app/hooks/useMeetMedia.ts`: `sendMicrophoneChoice`, `applyMicrophoneChoice`, `toggleMute`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `produce`, the `participantMuted` handler
- `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `toggleMute`
- `packages/sfu/config/classes/HostTurnOffs.ts`
- `packages/sfu/config/classes/Client.ts`: `turnedOffByHost`
- `packages/sfu/server/admin/controlPlane.ts`: `closeClientProducers`, `closeProducerById`, `closeProducerForMediaKey`, `turnOff`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `replacedSeats`
- `packages/sfu/server/socket/registerConnectionHandlers.ts`: the pings and their answers
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `onParticipantMuted`, `onParticipantCameraOff`, `turnOffPendingEntryMedia`
- `apps/web/test/in-call-device-intent.test.tsx`: "ADR 0100: a mute stays until the person unmutes"
- `packages/sfu/test/host-turn-off-while-away.test.ts`
- `apps/conclave-skip/Tests/ConclaveTests/HostTurnOffWhileJoiningTests.swift`
