# 0072. The phone keeps the words when live notes stop

- Status: Accepted
- Date: 2026-12-30

## Context

The stop dialog of the phone apps says that the transcript and the minutes so far stay available to export. We also promise that our server deletes the text at once when somebody stops live notes, and that people in the meeting can save their own copy. The notes worker does its part: it deletes everything and sends every person a `snapshot` with status `idle`, no lines and empty minutes. The phones put that empty snapshot in place of what they had, so nothing was left to export.

An empty `idle` snapshot means different things. Notes can have stopped just now, or while this phone was offline. Or there were none, for somebody who joins later. No message says "stopped", and the lines and the minutes carry no mark of the notes they belong to. Only the session does: `startedAt` is set when notes start, stays the same through a pause, a takeover and a reconnect, and is null when there are none.

## Decision

`NotesOnPhone` says which notes the text on this phone belongs to, and whether they still run: `none`, `running` or `ended`, with the room and `startedAt`. `NotesOnPhone` is the only place that decides what a session message means for the text (`following`, `areSameNotes`):

- Same room and same `startedAt`: the same notes. The text stays, and a snapshot from the server replaces it. A reconnect and a takeover are this case.
- `idle` after notes this phone knows: they ended. The text stays. It makes no difference whether the phone was online when they stopped.
- Another `startedAt` or another room: other notes. Lines, minutes, questions and answers go before anything new is shown. Notes that start without a `startedAt` after others ended are other notes too.
- `idle` and the phone knows no notes of this room: nothing to keep. This is the person who joins after the stop.

The text of a message counts only while notes run. Whatever arrives after the end is dropped, also an answer to a question that is no longer on the phone.

A line that was still open at the stop is kept as a finished one. The worker sends no final text for it, and the person has already read it. For the same reason an answer that the stop cuts off stays readable above its error.

The copy lives in `TranscriptState`, in memory. `resetAll` removes it when the person leaves the call. It goes nowhere by itself: only the export and copy buttons read it. The assistant in the chat gets lines only from notes that are live or paused (`ConclaveAssistantTranscriptPolicy`), so no company receives the kept words.

Ended notes offer only what works without the server. Export and copy do. A new question, another try for a failed one, new minutes and the recap do not, so they are not there. The Ask tab stays only when it has questions to read. Notes that end without a word show the start page, because a page that listens to nobody has nothing to say.

## Consequences

- Everybody who had the notes on their phone keeps them, not only the person who stopped them. The promise to delete is about our server.
- The phone cannot tell a stop from notes the worker removed because the room was quiet for hours (ADR 0048). Both end the notes, and both leave the copy.
- A person who wants to keep the text has to export it before they leave the call or before somebody starts new notes.
- The answers of the Ask tab go when new notes start. They are about the old words.
- The web app still clears its page at a stop.

## Alternatives considered

- **Keep the text on the server for a while:** it breaks the promise that a stop deletes it.
- **Write the copy to the phone's storage:** the person did not ask for a file, and it would outlive the call.
- **A new message from the worker that says "stopped":** a phone that was offline misses it and needs the comparison of `startedAt` anyway.
- **Keep the text on every empty snapshot:** the text of one meeting could then appear in the next one.
- **Drop open lines at the stop:** the last words before a stop are often still open, and they would vanish from the screen.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptModels.swift`: `NotesOnPhone`, `NotesIdentity`
- `apps/conclave-skip/Sources/Conclave/Core/State/TranscriptState.swift`: `followNotes`, `finishOpenLines`, `forgetText`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/TranscriptService.swift`: `applySession`, `notesTextTypes`, `replaceText`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptPolicies.swift`: `TranscriptViewPolicy`, `AskRowPolicy`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/NativeConclaveAssistantService.swift`: `ConclaveAssistantTranscriptPolicy`
- `apps/web/transcript-worker/src/room.ts`: `stopSession`
- `apps/conclave-skip/Tests/ConclaveTests/StoppedNotesTests.swift`, `apps/conclave-skip/Tests/ConclaveTests/Skip/SafetyBridgeTests.kt`
