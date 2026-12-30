# 0077. A key being added shows its start and its last four characters

- Status: Accepted
- Date: 2026-12-30

## Context

The phones hid a pasted AI key behind dots only. When the company refused it, nobody could tell whether the right key was in the field. People have several keys, and the pages they copy them from name a key by its start and its last four characters.

## Decision

Both phones add a key in a short sheet over the AI providers list. While it is there, and only on this phone, a pasted key shows as `sk-proj •••• 3f9a`: the known start of its company and the last four characters.

- `RoomAIKeyPolicy.shortForm` makes that text. A key under 12 characters stays dots only, and the start is left out when fewer than 8 characters would stay hidden.
- A key typed by hand shows dots while it is typed, as before. The short form comes when the field loses the focus or the key is sent.
- The field itself stays a password field with the whole key. The short form is drawn over it and hidden from screen readers, so TalkBack and VoiceOver say what they said before and never read a part of the key.
- The key leaves the phone only in the request that adds it. The editor drops it once the room has it, and a closed sheet drops it too, unless a check still runs.
- A stored key shows no part of itself, because the server sends none ([ADR 0003](0003-ai-credentials-stay-on-trusted-servers.md)).

`RoomAIPresenter.request` is the one place that says which sheet is open, for a company, for a use of the list and for a feature that waits for a key. The sheet closes itself when your key is in or when the stored key is gone.

## Consequences

- Somebody who looks at the screen sees four characters of the key. They are not enough to use it.
- The page of a company and its route are gone. The list opens the sheet.
- The sentence "Your account pays" stands under your own key only. Under the key of somebody else it would be wrong.

## Alternatives considered

- **Dots only:** a refused key cannot be told from another one.
- **A button that shows the whole key:** the person may be sharing the screen.
- **The company page:** it is a whole page for one field, and the list it belongs to is out of sight.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/AI/RoomAIPolicy.swift`: `RoomAIKeyPolicy.shortForm`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/AI/RoomAIPresenter.swift`: `RoomAIKeyEditor`, `openKey`, `followRequest`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/ai/AIKeySheet.kt`, `apps/conclave-skip/Sources/Conclave/Features/Meeting/AI/AIKeySheet+iOS.swift`
- `apps/conclave-skip/Tests/ConclaveTests/RoomAITests.swift`, `apps/conclave-skip/Tests/ConclaveTests/Skip/AIKeySheetBridgeTests.kt`
