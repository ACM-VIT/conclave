# 0063. An arrow end stores the shape it is attached to

- Status: Accepted
- Date: 2026-12-25

## Context

An arrow drawn on the whiteboard snaps to the shapes at its ends, but only its coordinates were saved. Moving or resizing a shape left the arrow behind.

A board is a Yjs document, and each element is one plain value in a list. A change deletes the value and inserts a new one, so two people who change the same element at the same moment leave two copies of it.

## Decision

An arrow keeps its coordinates and may also name the shape at each end (`startTargetId`, `endTargetId`). An end without a name, or whose shape is not on the page, is a fixed point.

The drawn place of an attached end is worked out from the shape every time the board is read, in `getPageElements`. Drawing, hit testing, the eraser, the selection box and the image export all read the board there, so they agree. Moving, resizing or turning a shape writes only that shape.

The saved coordinates are the arrow's last place for the cases where the named shape is gone. Deleting a shape writes the drawn coordinates into its arrows and removes the name, in the same transaction, so one undo brings back both. If the arrow would still jump, because the two shapes overlapped, its other end is released too.

When the shapes leave no room between them, the arrow runs from center to center, so it never points backwards.

An attached arrow has no rotation of its own. Dragging its body further than the snap distance takes it off both shapes, and bringing it back in the same drag puts it back on. Dragging one end moves or detaches only that end.

If two copies of one element exist, every reader shows the later one in the list, and the next change to the element removes the rest.

## Consequences

- Two people who each move one shape of an arrow never write the arrow, and both see it between the two new places.
- Every read of a page with an attached arrow looks up the shapes by ID once.
- Both ends cannot be attached to the same shape. An arrow drawn inside one shape stays a free arrow.
- An attached arrow reads another element, so one malformed element could take every arrow down with it. `getPageElements` leaves out elements that do not match `elementSchema.ts`, such as one without its text or one placed more than a million units away. They stay in the document and are never drawn.
- Undoing the creation of a shape does not go through `removeElement`. If someone else had attached an arrow to that shape, the arrow returns to its saved coordinates.
- Arrows saved before this change name no shape and stay where they were drawn.

## Alternatives considered

- **Write new coordinates for every attached arrow on each move:** rejected. A drag would send every arrow with every pointer move, and two people moving the two shapes would each leave a copy of the arrow with one end wrong.
- **Save an offset from the shape instead of aiming at its center:** rejected. It needs a rule for resizing, and drawing already aims at the center.

## Code

- `packages/apps-sdk/src/apps/whiteboard/core/tools/arrowSnap.ts`: `followAttachedArrows`, `detachArrowsFrom`, `moveArrowEnd`, `pullArrow`
- `packages/apps-sdk/src/apps/whiteboard/core/doc/index.ts`: `getPageElements`, `removeElement`, `keepOneCopyEach`
- `packages/apps-sdk/src/apps/whiteboard/core/model/elementSchema.ts`: `isDrawableElement`
- `apps/web/test/whiteboard-attached-arrows.test.ts`
- `apps/web/test/whiteboard-concurrent-edits.test.ts`
