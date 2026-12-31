# 0078. Android settings rows take their shape from their place

- Status: Accepted
- Date: 2026-12-30

## Context

The Android settings pages were lists of plain rows on the page's own colour, with a line between them. The new design puts rows in groups: 2 dp apart, round at the outer corners of a group and nearly square inside it. Which rows exist depends on the role, the device and the state of the call, so the first and last row of a group change while a page is open.

## Decision

`GroupedRows.kt` holds the only row the settings, host, webinar, account and AI pages are made of, and the only row of Meeting details, Participants, Activities and the audio output sheet. A list says which of its items are rows (`isRow`). `groupedRowEdges` looks at the neighbours: a row next to something that is not a row, or at the end of the list, is the edge of its group. A caller cannot pass a corner.

Participants is one lazy list of up to hundreds of people, and searching changes its rows on every key press. `peopleListItems` therefore puts the edges on each item while it builds the list, and a row that comes on screen looks at nothing but its own item. A person's picture takes the place of the round icon holder, at the same size.

A row clips itself, so a press or a focus ring has the shape of the row. A row that saves keeps a place for its spinner, and the switch shows its spinner in the thumb, so nothing moves.

The rows of a video on the watch page have two buttons and no icon holder, because the holder would leave a third of the row for the title. Their buttons always take the room of the widest pair, "Add to queue" and the menu, also while the row shows "Play now" or a spinner. A title then wraps the same way before and after a tap.

A row that can be swiped away is clipped as a whole, so the colour behind it has the shape of the row. The actions for a screen reader (remove, move up, move down) are on the row itself. On a box around it they would sit on a target without a name.

Switches of the four AI uses are a second target on the row (`GroupedSplitSwitchRow`). The switch carries the name of the use as its own label, because a screen reader reaches it apart from the row.

Every page has its title beside the back arrow, in the heading font and at one size, and it stays there while the page scrolls. A long title gets smaller before it is cut.

## Consequences

- A new row in a list gets the right corners without a change to its neighbours.
- A gap, a heading or a note between two rows splits the group.
- Rows that hold a control of their own (the level meter, the appearance choice) use `GroupedRow` directly and still get the shape.

## Alternatives considered

- **Pass first, middle or last to each row:** the row that is last changes with the role, and a wrong value only shows on a phone in that role.
- **One card per section:** a lazy list would have to build a whole section at once, and the design has a gap between rows.
- **A large title that shrinks into the bar:** the title sat under the arrow in one font and jumped beside it in another as soon as the page scrolled.
- **The Material list item:** it draws square rows on the page's colour, and its dividers stay visible in the gap.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/ui/components/GroupedRows.kt`: `groupedRowEdges`, `groupedItems`, `GroupedRow`, `GroupedSplitSwitchRow`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/components/ConclavePageTitle.kt`: `ConclavePageTitleBar`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/components/AudioRouteList.kt`: `AudioRouteList`, `AudioRouteSheetFrame`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/people/ParticipantsPage.kt`: `peopleListItems`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/apps/AppPages.kt`: `AppWatchVideoRow`, `AppSwipeToRemove`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/GroupedRowsBridgeTests.kt`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/AppPageRowsBridgeTests.kt`
