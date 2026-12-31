# 0086. Captions show two people at once

- Status: Accepted
- Date: 2026-12-31

## Context

The caption strip on the phones showed the newest words of the whole call. When two people talked at once it jumped between them, and one of them could never be read.

## Decision

- Everybody who is talking has a line of their own, two at most. A line keeps its place until its person has been silent for six seconds.
- A finished line gives its place to the next person who starts to talk. People who take turns therefore share one line, as before, and two lines mean that two people talked at once.
- A third person waits until one of the two finishes.
- Finished words from somebody without a line are shown only when nobody has said anything newer. Notes can correct a sentence long after it was said, and that correction must not take the place of a later sentence or come back to an empty strip. A correction still changes the line its person has.
- When the phone gets the whole transcript again, after a short break in the connection, every line takes the newest words of its person from it. Somebody who finished during the break then counts as finished and gives the place away. A person whose words are gone loses the line, and nobody gets a new one, because old words are not captions.
- Older speech that is finished late never replaces newer words of the same person.
- With two people the name stands above the words and each line has a fixed height. Beside the words, a long sentence would push the name out of view, and a line that grows would move the other one.
- In a short window, such as a phone on its side, each person has a single row with the name beside the newest words. Two stacked captions would cover the room name and the buttons at the top.
- Both lines are drawn together, at most ten times a second. A clock for each line would redraw the strip twice as often.

## Consequences

- The strip grows upward over the stage. Tiles and controls stay where they are.
- A third person who starts and finishes while two others are still talking is only in the transcript.
- A service that sends only finished sentences cannot say who is talking at the same moment. The strip then shows the newest sentence, as before.

## Alternatives considered

- **Remove a line as soon as its sentence is finished:** the strip would grow and shrink in every pause between two sentences.
- **Newest person on top:** the lines would change places while they are read.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptModels.swift`: `CaptionLinePolicy.placing`, `CaptionLinePolicy.refreshed`, `CaptionLineFeed`
- `apps/conclave-skip/Sources/Conclave/Core/State/TranscriptState.swift`: `publishCaption`, `replaceCaptions`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/CaptionsStrip+iOS.swift`: `CaptionsStripSpeaker`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/CaptionsStrip.kt`: `CaptionSpeaker`, `CaptionSpeakerRow`
- `apps/conclave-skip/Tests/ConclaveTests/TRN1CaptionsTests.swift`
- `apps/conclave-skip/Tests/ConclaveTests/CaptionOrderTests.swift`
