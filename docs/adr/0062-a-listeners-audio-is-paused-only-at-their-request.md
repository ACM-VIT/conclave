# 0062. A listener's audio is paused only at their request

- Status: Accepted
- Date: 2026-12-25

## Context

A speaker was once heard by only some people (issue #177). Audio consumers started paused, and a lost or rate-limited `resumeConsumer` left that one listener in silence. Audio consumers have started unpaused since, but a sweep still went through every room every 10 seconds and resumed audio that nobody had asked to pause (issue #282).

Two pieces of server code can pause a consumer: `consume`, which never does it for audio, and `setConsumerPreferences`. No app pauses audio with the second one, and the phone app 1.0.11 never sends it. What could still go wrong was a race inside the server:

- mediasoup changes `consumer.paused` only when the worker answers. `resumeConsumer` read it while a pause was on its way, saw a running consumer and sent nothing. The pause then landed.
- `setConsumerPreferences` waited for its layers and priority before it sent the pause, so a resume that arrived later could go out first. In a batch each pause also waited for every item before it.

## Decision

- `resumeConsumer` always sends the resume. The worker handles requests in order, so it undoes any pause sent before it.
- A pause is sent as soon as its request is handled, before layers and priority. A resume still goes last, so video starts on the right layer.
- A batch combines the updates for each normalized consumer ID, later values over earlier ones, before starting updates for different consumers together. This keeps an earlier resume in the batch from undoing the final pause. The acknowledgement has one result per input position, with repeated IDs sharing the combined update's result.
- There is no sweep. The other paths make new consumers through `consume`, so their audio starts unpaused: a reconnect, a replaced seat, a move to another server and a rebuilt transport. An ICE restart leaves the consumers as they were.

## Consequences

- A listener's audio no longer depends on a timer, and no code has to guess whether a pause was meant.
- New server code that pauses an audio consumer for its own reasons must also resume it.
- A resume of a consumer that already runs costs one worker request.

## Alternatives considered

- **Keep the sweep as a safety net:** rejected. It hid the race for up to 20 seconds of silence, and missed it when the pause also set a priority.
- **Track the wanted state next to `consumer.paused`:** rejected. The order of the requests already says it.

## Code

- `packages/sfu/server/socket/handlers/mediaHandlers.ts`: `applyConsumerPreferences`, `resumeConsumer`
- `packages/sfu/test/everyone-hears-the-speaker.test.ts`
