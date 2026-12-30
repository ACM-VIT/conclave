# 0084. Live notes show what they are for and redraw one paragraph

- Status: Accepted
- Date: 2026-12-30

## Context

On the phones the Live notes page said "Live, hosted by you" above the words, had floating buttons on both sides of it, and somebody who may not start notes saw one row on an empty page. A person who talked for minutes got one block of text without end. Every new word measured that whole block again.

## Decision

- Before notes start, the page lists what they give: transcript, questions and minutes. Whoever may start them gets the button at the bottom. Everybody else reads there that they wait for the host. A view-only person who cannot ask does not see the row about questions.
- While notes run, the page says nothing about it. The words are the sign. Paused, reconnecting and ended stand beside the title on Android and at the left of the bar on iPhone, so nothing moves when the state changes.
- Questions and minutes look like they do on the website. A page without content has two centred lines and nothing else. The suggested questions stand right above the field and are sent when tapped. A text already in the field stays there.
- Minutes are one summary box and then sections with a count that can be closed. Owner and date are tags. The refresh button and the recap wait until there are minutes.
- A turn is cut into paragraphs once it passes 240 characters, at the end of a finished piece of speech. The following paragraphs have no name and picture. Only the last one changes while somebody speaks.
- A change in the middle of a turn builds the rest of that turn again, because every cut after it can move.
- On Android your own picture sits at the bottom right on this page, also above the field for questions, so it stays in place when you change the tab.

## Consequences

- Pause, stop, export, copy and the recap are in one menu. The header has one button and the way out.
- A single piece of speech longer than 240 characters stays one paragraph.

## Alternatives considered

- **A page that only says "Waiting for the host":** the owner found it empty and dead.
- **A box for every line of the minutes:** six boxes with one line each took a whole screen.
- **Cut by time:** a slow speaker would get paragraphs of a few words.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptPolicies.swift`: `aboutTabs`, `waitsForHost`, `titleStatus`, `emptyKind`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptFeed.swift`: `paragraphLength`, `turnEnd`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Transcript/TranscriptPanel+iOS.swift`, `apps/conclave-skip/Sources/Conclave/Skip/ui/transcript/TranscriptPage.kt`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/panels/InCallPage.kt`: `miniTileAtBottom`
- `apps/conclave-skip/Tests/ConclaveTests/TRN2TranscriptPanelTests.swift`
