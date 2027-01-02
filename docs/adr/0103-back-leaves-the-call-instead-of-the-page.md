# 0103. Back leaves the call instead of the page

- Status: Accepted
- Date: 2027-01-02

## Context

A phone's Back button or swipe is easy to press by accident. When a meeting was opened from another page in the same tab, one press unloaded the page and ended the call: no question, no Rejoin, and the others saw the person leave.

A page cannot refuse Back. It can only own the history entry that Back lands on. Chrome also skips entries a page adds before the person has touched it ([history manipulation intervention](https://chromium.googlesource.com/chromium/src/+/main/docs/history_manipulation_intervention.md)). The tap on Join comes before the call, so an entry added when the call starts is kept.

## Decision

`useBackLeavesCall` keeps one rule: the page sits on an extra history entry exactly while it is in the call.

- The call starts: it adds an entry with the same address. Back then lands on the meeting page's own earlier entry, and the app does what its Leave button does: the call ends and the card with Rejoin is shown.
- The call is over, however it ended, or a reload put the page back on the join card: it steps off the extra entry by itself. The next Back is an ordinary one. This covers meetings and webinar attendees alike.
- Any other move between entries of this page while no call is running loads the page it lands on. These entries share one document, so without a load the address would change and the screen would not.

The extra entry carries a mark in `history.state`, which survives a reload. That is how a reloaded page knows it has to step off.

In Chrome a step back cancels a page load that has already started (measured with Chrome 2027-01-02; Firefox did not do this, WebKit only within the same task). `beforeunload` fires before the step could run, so once it has fired the hook leaves the history alone. A page the browser brings back from memory (`pageshow` with `persisted`) starts over.

## Consequences

- One press of Back during a call never leaves a person without a way back into it.
- Leaving to the page before the meeting takes two presses during a call and one press otherwise.
- Forward after a call opens the meeting page again.
- Back from the card of a meeting started on the home page loads the home page, also while joining or waiting.
- A webinar viewer who is let in without a tap, and has not touched the page since, can still lose the page with Back in Chrome. Opening the webinar again lets them straight back in. Any touch ends this.
- Code that reads or replaces `history.state` during a call has to keep the mark.

## Alternatives considered

- **`beforeunload` question:** rejected. Phone browsers show it unreliably or not at all, and it would also ask on every reload.
- **Ask "Leave the call?" in the page:** rejected. Leave asks nothing anywhere else in the app, and the card after it already has Rejoin.
- **Put the entry back and ignore Back:** rejected. It traps people on the page.
- **Leave the extra entry behind and react when Back lands below it:** rejected. Each screen after a call needed its own reaction, and the ones without it swallowed a press.

## Code

- `apps/web/src/app/hooks/useBackLeavesCall.ts`: `useBackLeavesCall`
- `apps/web/src/app/meets-client.tsx`: `leaveRoom`
- `apps/web/test/back-leaves-call.test.tsx`
