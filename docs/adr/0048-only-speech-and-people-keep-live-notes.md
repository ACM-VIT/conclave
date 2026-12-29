# 0048. Only speech and people's actions keep live notes

- Status: Accepted
- Date: 2026-12-23

## Context

Live notes are deleted after six quiet hours. The worker used to restart that time at every save while a tab was open. It also saves when nobody did anything: after its own restart, when a tab reconnects, and when the controller leaves. One forgotten tab could keep notes for days.

## Decision

`noteActivity` moves the time, and a save does not. These count: audio the voice check does not call quiet, captions with words, and an accepted start, takeover, language change, pause, resume, question or minutes refresh.

A caption counts from the moment the words were spoken, so a late answer from a provider adds no time.

A takeover by the person who already controls the notes, with no language chosen, does not count. The web and phone apps send that by themselves after a restart, and the worker cannot tell it from a tap.

## Consequences

- An open tab in a silent room loses its notes six hours after the last words.
- Someone who taps "Resume notes" on their own session and then says nothing gets no extra time.
- A new command from a person has to call `noteActivity`.

## Alternatives considered

- **A flag on automatic takeovers:** every client would have to send it, and one that forgets would keep notes for longer than we promise.

## Code

- `apps/web/transcript-worker/src/room.ts`: `noteActivity`, `tabTakesOwnNotesBack`, `expireSnapshot`
- `apps/web/test/live-notes-retention.test.ts`
