# 0103. Back leaves the call instead of the page

- Status: Accepted
- Date: 2027-01-02

## Context

A phone's Back button or swipe is easy to press by accident. When a meeting was opened from another page in the same tab, one press unloaded the page and ended the call: no question, no Rejoin, and the others saw the person leave.

A page cannot refuse Back. It can only own the history entry that Back lands on. Chrome also skips entries a page adds before the person has touched it ([history manipulation intervention](https://chromium.googlesource.com/chromium/src/+/main/docs/history_manipulation_intervention.md)). The tap on Join comes before the call, so an entry added when the call starts is kept.

## Decision

`useBackLeavesCall` adds one history entry with the same address when the call starts. Back then lands on the meeting page's own earlier entry, and the app does what its Leave button does: the call ends and the "You left" card offers Rejoin.

The entry carries a mark in `history.state`, which survives a reload, so joining again on the same page does not add another. Once the call is over, Back opens whatever page it lands on with a full load. That entry belongs to the same document, so without the load the "You left" card would stay and the press would seem to do nothing.

## Consequences

- One press of Back never leaves a person without a way back into the call.
- Leaving to the page before the meeting takes two presses during a call.
- After Leave, the first Back shows the join card of the same meeting.
- Code that reads or replaces `history.state` during a call has to keep the mark.

## Alternatives considered

- **`beforeunload` question:** rejected. Phone browsers show it unreliably or not at all, and it would also ask on every reload.
- **Ask "Leave the call?" in the page:** rejected. Leave asks nothing anywhere else in the app, and the card after it already has Rejoin.
- **Put the entry back and ignore Back:** rejected. It traps people on the page.

## Code

- `apps/web/src/app/hooks/useBackLeavesCall.ts`: `useBackLeavesCall`
- `apps/web/src/app/meets-client.tsx`: `leaveRoom`
- `apps/web/test/back-leaves-call.test.tsx`
