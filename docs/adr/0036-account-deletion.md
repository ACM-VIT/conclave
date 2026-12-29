# 0036. Delete the signed-in person's data before clearing the session

- Status: Accepted
- Date: 2026-12-23

## Why deletion has its own endpoint

The web and phone apps post to `/api/auth/delete-user`. A Conclave session can last a year. Better Auth's built-in delete handler rejects it after a day, even when the person can still cancel bookings and delete their meetings. The account has no separate password or permanent account row.

We override only that handler. Better Auth still checks the origin and the authoritative session. The web server deletes the data of the address the session has [proven](0046-a-session-acts-only-as-an-address-its-provider-verified.md) and refuses a session that has none. The existing confirmation identifies the signed-in person. This avoids another provider sign-in and keeps freshness checks on other endpoints. Anyone with control of a valid session can delete the account.

## What the SFU removes

The web server sends one POST to `/account/delete` with the configured SFU secret and the normalized email. The caller cannot select an account, a tenant or an admin override. The meeting seat ID plays no part.

One SFU can serve several tenants, and the same email in another tenant is another account. `deploymentTenants` names the tenants of a deletion once: the deployment's own and the older names it still serves. The same list decides which schedules, booking profiles, calendars and room records go. The saved task carries it, so a restart with another `SFU_CLIENT_ID` does not change what is deleted.

All SFUs share one store, so any of them can do this. The web server asks them in order, for at most 20 seconds each. It goes on when one is unreachable, too slow or broken, and stops when one refuses, since the next would refuse too. An SFU that seemed silent may have finished the work. Repeating it is safe: the records are already gone, and each notice was queued once with them.

One [control-plane transaction](0024-one-atomic-control-plane-store.md) removes the person's hosted meetings and webinars, booking profiles, hours, event types, bookings, calendar connections and associated tasks. Removing a meeting also removes its invitee state. An attendee's email matches only a booking, never an unrelated host's manual meeting. For a future scheduled booking we run the cancellation command first, then queue a notice to the other person. The existing cancel command handles calendar work but sends no mail itself. When the attendee deletes, the host's calendar keeps its normal cleanup task.

Only bookings that lie ahead leave the Google calendar. The event of a booking that has started or is over stays, for the host and the attendee alike. It says where that person was, in a calendar that is theirs and not ours, and removing it would rewrite the other person's history too. They can delete it in Google Calendar.

The same transaction records the remaining work. A room owner record, an email and a Google request cannot share a database commit. The route waits only for the owner records, which are ours and must be gone before we report success. The meeting timer runs the notices and the calendar cleanup within seconds. An outage at a mail or calendar service therefore never stops a person from deleting their account. The timer retries each task after 30 seconds, then 2, 10 and 30 minutes, then 2 and 6 hours, and then drops it. So nothing of a deleted account stays in this queue for more than about nine hours of running time. Only the owner record task has no last attempt. A task lease prevents concurrent workers from settling each other's attempts. A lost delivery acknowledgement can cause a duplicate email. A task keeps only the fields its action needs. Calendar credentials keep their existing encryption at rest. Cleanup uses the original grant to remove tracked cancellation events and revoke access, then discards the credentials. It saves its progress and renews its lease after each event, so a long list neither repeats nor runs twice. An event Google does not find counts as deleted only if no insert for it can still land. Revocation ends the means to delete events, so it waits for them, but the last attempt revokes access even if some events could not be deleted. A pending calendar insert can delay deletion until its lease expires.

Deletion always ends our access at Google, as the delete page promises. Google ends it for the whole Google account, not for one grant. So another Conclave account that uses the same Google account, in any tenant, loses its calendar connection too. Its bookings stay, and it is asked to connect again the next time we need a new token or save an event. The same holds for a person who comes back and connects again while the old task is still retrying. One person can hold several booking profiles, so one task holds all calendars of a deletion. It deletes the events of every calendar before it revokes any. The cost is that a stuck event in one calendar delays the end of access for the others, at most until the last attempt.

Two people who delete separate Conclave accounts with the same Google account at the same moment still have two tasks. The later one may then leave cancelled events in that Google calendar. We accept this rather than coordinate tasks.

Live calls continue with their existing participants and permissions until they leave or the room closes. Deletion removes the persisted owner and their recovery roles from their codes, including older file versions. A late write from the live room cannot restore the owner. A stalled write can still create an old version number under a newer one, so the losing writer removes its own file. In a room record, `ownerEmail: null` means nobody owns the code, as when a guest made it. A record without `ownerEmail` means no one has said whose it is. Deletion leaves the second. The live room keeps saving, and such a record makes its saves drop the owner. The next room fills the owner in as it does for a code with no record: whoever creates the meeting, else nobody. So no separate mark has to be cleared.

Room files are named by a hash, so each record names its tenant. A record saved before this change names none. Deletion clears its owner too, since leaving an email behind is worse than losing the host of an old code. The SFU keeps writer and generation information, pass expiry and unrelated participants' recovery state. It releases deleted schedules through its regular reconciliation.

## Provider access and limits

The iPhone sends the one-time Apple code in `X-Conclave-Apple-Code` on Apple social sign-in. After Better Auth verifies the identity token, the server exchanges the code with the app bundle ID and `APPLE_APP_CLIENT_SECRET`. If the web client ID is the bundle ID, the existing secret also works. The subject and audience must match before the refresh token goes into Better Auth's encrypted account cookie. Deletion revokes the current session's matching Apple grant with the original client credentials.

The app in the App Store sends no code, and Apple or our configuration can fail at any time. None of that may keep a person out of their account or stop them from deleting it. Without a usable grant the sign-in goes on, and the account cookie holds an Apple account with no refresh token. Deletion then succeeds and its `message` tells the person to remove Conclave in their Apple settings. It does the same when Apple refuses the revocation, since client secrets expire within six months.

The website can supply its encrypted local voice token. The server verifies its owner against the session and removes that copy at ElevenLabs. If ElevenLabs refuses, the account is still deleted and the message points to Voice messages, where the browser keeps the token. Better Auth has no database here and gives the same person a new user ID at each sign-in, so the token names its owner by a hash of the account email. Tokens made before this change name the user ID and still work within that sign-in. There is no server index of voices or grants held by other devices. Missing, unreadable or unrelated tokens cannot identify a copy. Other devices' sessions remain valid. Signing in again or using another session can create new records.

A failure at the SFU leaves the sign-in available for retry. Some data may already be gone. On success the server clears the current account and session cookies. It keeps the existing import history and deletion hashes and IDs to prevent restored legacy data from reappearing. Deletion does not edit unrelated hosts' invitations, existing recipient mail, local settings, saved copies, operational logs, support records, reports or backup archives. Those follow their own retention rules.

## Alternatives considered

- **Keep Google access while another connection uses the same Google account.** We built this and dropped it. It breaks the promise to the person who asked for deletion. It also needs a sure Google identity, and a stored calendar email is not one: it falls back to the sign-in address.
