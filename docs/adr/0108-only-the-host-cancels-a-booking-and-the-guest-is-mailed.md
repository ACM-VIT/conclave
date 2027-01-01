# 0108. Only the host cancels a booking, and the guest is mailed

- Status: Accepted
- Date: 2027-01-02

## Context

A host can cancel a booked time. Cancelling frees the time, deletes the Google Calendar event and makes the meeting link say that the meeting was cancelled. Google is told `sendUpdates=none`, so it mails nobody, and the guest would only find out on opening the link.

Deleting an account already had to tell the other person, so the control plane has a `deletionTask` queue with a `cancellation` mail that survives a restart and is retried.

A guest books without an account. Nothing they hold proves who they are: the booking id is public to anyone with the meeting link, and the host and the calendar file have it too.

## Decision

Cancelling puts the same `cancellation` task in the same commit as the status change. The task is written only when this SFU can send booking mail, so a server without mail does not retry for a day and give up. The booking page tells the host which of the two will happen, also when the booking has no guest address.

Another tab can start the meeting again before the mail leaves. The queue therefore reads the meeting in the commit that claims the task: if it exists and is not cancelled, the task is dropped. Cancelling again while a mail is being sent keeps that claim and updates only what the mail says. A meeting that no longer exists still gets its mail, because deleting an account removes the meeting in the same commit. The task is named after the meeting, so cancelling, starting and cancelling again before the mail leaves still sends one mail.

Only the host, or an admin, may cancel.

## Consequences

- The guest gets the mail within about five seconds, or later if the mail service is down.
- A meeting started again after the mail left sends no second mail to take it back.
- The queue is named after account deletion but now also carries a normal cancel.
- A guest who cannot come has to answer the confirmation mail.

## Alternatives considered

- **Send the mail inside the request:** a mail service that is down would lose the message or fail a cancel that already happened.
- **Let Google mail the guest:** most hosts have no calendar connected, and booking mail is ours everywhere else.
- **Let a guest cancel with the booking id:** anyone with the meeting link could cancel. It needs a secret that only the confirmation carries.

## Code

- `packages/sfu/server/controlPlane/meetingCommands.ts`: `cancelMeeting`
- `packages/sfu/server/accountCleanup.ts`: `perform`, `drainAccountCleanup`
- `apps/web/src/app/schedule/schedule-client.tsx`: `CancelBookingDialog`, `guestNotice`
- `packages/sfu/test/control-plane-calendar-tasks.test.ts`
