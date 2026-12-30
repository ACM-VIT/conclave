# 0081. Every speaker has an OpenAI stream of their own

- Status: Accepted
- Date: 2026-12-30

## Context

Every microphone reaches the transcript worker on its own, with its speaker's name. With OpenAI, all speakers shared one Realtime session, which has one input buffer. The worker committed that buffer whenever the speaker changed, and 1.2 s after each first chunk. Audio arrives in 250 ms pieces, so two people talking at once made it commit about every 250 ms, and a person alone lost the thread every 1.2 s.

`packages/sfu/scripts/measure-live-notes.ts` runs the real worker and the real relay against a stand-in provider. Names were right, but the words were not:

| Lines per spoken sentence | One voice | Two at once | Three at once | Eleven at once |
| --- | --- | --- | --- | --- |
| Shared buffer | 3.7 | 10.8 | 11.1 | 11.4 |
| One stream per speaker | 1 | 1 | 1 | 1 |
| Words cut in half, shared buffer | 4 of 29 | 35 of 48 | 51 of 72 | 125 of 176 |
| Words cut in half, one stream per speaker | 0 | 0 | 0 | 0 |

OpenAI's documentation (read 2026-12-30) says `gpt-live-transcribe` sends words as speech arrives and a final transcript for each commit, needs `turn_detection: null`, and asks the client to commit when speech ends ([realtime transcription](https://developers.openai.com/api/docs/guides/realtime-transcription)). Finals of different commits can arrive in any order and are matched by `item_id`. A session lasts at most 60 minutes. A limit on concurrent transcription sessions is not documented.

## Decision

**A turn ends at a pause.** Both relays, the SFU's and the browser's, send `audio.clear` 800 ms after a speaker's last speech. The `audio.commit` message and the worker's 1.2 s timer are gone. The worker commits a turn when the relay ends it, after 700 ms of audio its voice check calls quiet, or 3 s after the last audio. A turn longer than 15 s is committed at its next quiet chunk, and at 30 s in any case.

**One stream per speaker.** `SpeakerStream` holds one Realtime session for one person and carries that person's turns one after another. Nobody else's audio is ever on it, so a name cannot be wrong and one person's end of turn cannot cut another's sentence. Within a stream, commits are acknowledged in order, so an unknown `item_id` is the oldest turn without one.

**Eight streams per room**, counted by the `SocketBudget` of [ADR 0029](0029-one-sarvam-socket-per-turn.md) with its own limit. When a ninth person talks, the stream that has been free the longest closes. If none is free, the next one to end a turn is closed after its answer. Until then the ninth person's audio waits in the room's 8 MiB store and is shown late, never under someone else. If the store fills, it drops audio already sent to a provider before audio nobody has heard yet, and the line shows the gap marker.

**A lost stream.** A stream that drops, errors, or owes an answer for 20 s loses only its own turns. An answer gives more time to its own turn and the turns after it, never to an older one. Each is replayed once on a new stream. The words already on screen stay until the replay has told at least as much, so the line does not shrink while it is told again. The final answer always wins, also when it is shorter, because the replay had all of the turn's audio. If the store dropped part of that audio, words on screen stay with the gap marker, and a line without words starts with the marker. A second loss keeps the words and adds the gap marker. A stream older than 50 minutes is replaced between two turns.

**Hum** follows ADR 0029 for both providers (`HumGate`): after 10 s of quiet audio without a word, the speaker is held back for up to a minute, so a noisy room does not keep one of the eight streams.

**The connect limit covers connecting only.** It used to stay attached to the open socket, so a socket opened for a speaker was killed 10 s later, with either provider.

**Live words are sent before they are saved.** Cloudflare holds outgoing messages until earlier writes are stored, so saving first made every word wait for storage. Every word is still saved right after it is sent, so what people saw survives a restart. A save of 500 lines takes about 0.2 ms.

## Consequences

- A final line arrives about 1.1 s after the last word instead of about 0.5 s, because the turn waits for the pause. The words themselves are on screen while the person talks.
- OpenAI bills audio duration, so the same speech on more streams costs the same. Whether an open, silent stream is billed is not documented. A stream closes after two idle minutes.
- Words of an unfinished line that OpenAI never confirms now end with the gap marker, as they do with Sarvam.
- With Sarvam, words still appear only when a turn ends, because the API we use sends finals only. Its realtime API sends partial words. Moving to it is a separate decision that needs a paid test.
- People who share one microphone appear under one name. Neither provider separates voices in a live stream.
- Revisit the limit of eight if real meetings show people waiting for a stream.

## Alternatives considered

- **One OpenAI stream per turn, as with Sarvam:** rejected. OpenAI names every item, so a stream can safely carry the next turn, and a new session for every "yes" adds a connection wait to the first word.
- **Keep the shared buffer and queue speakers one after another:** rejected. The second speaker's words would wait for the first to finish.
- **Server voice detection:** not available for `gpt-live-transcribe`.
- **A spare open stream for the next new speaker:** not added. In the measurement, people whose stream had to open first (250 ms) saw their first word as soon as the person who used the open one, 0.54 s after they started. Check this with the real service.

## Code

- `apps/web/transcript-worker/src/transcription/openai-realtime.ts`: `SpeakerStream`, `OpenAiTranscriptionSession`
- `apps/web/transcript-worker/src/transcription/lane-pool.ts`: `LanePool`; `lane-socket.ts`: `LaneSocket`; `hum-gate.ts`: `HumGate`; `socket-budget.ts`: `SocketBudget`
- `apps/web/transcript-worker/src/audio-store.ts`: `enforceBudget`
- `apps/web/transcript-worker/src/room.ts`: `sendChunk`, `applyLineDelta`
- `packages/sfu/server/transcript/audioBatcher.ts`: `endPausedTurn`; `apps/web/src/app/lib/transcript-audio.ts`
- `packages/sfu/scripts/measure-live-notes.ts`: the measurement, about 30 seconds
- `apps/web/test/transcript-speaker-streams.test.ts`, `apps/web/test/transcript-audio-relay.test.ts`, `apps/web/test/transcript-oracle/`
