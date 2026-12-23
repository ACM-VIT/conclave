# 0036. Delete the signed-in person's data before clearing the session

- Status: Accepted
- Date: 2026-12-23

## Why deletion has its own endpoint

The web and phone apps post to `/api/auth/delete-user`. A Conclave session can last a year. Better Auth's built-in delete handler rejects it after a day, even when the person can still cancel bookings and delete their meetings. The account has no separate password or permanent account row.

We override only that handler. Better Auth still checks the origin and the authoritative session. The web server takes the verified email from the session. There are two exceptions to verification: the loopback development sign-in, and the `placeholder.invalid` address Better Auth derives from the provider account when a provider gives none. The existing confirmation identifies the signed-in person. This avoids another provider sign-in and keeps freshness checks on other endpoints. Anyone with control of a valid session can delete the account.

## What the SFU removes

The web server sends one POST to `/account/delete` with the configured SFU secret and the normalized email. The SFU uses its deployment namespace and its aliases. The caller cannot select an account, a tenant or an admin override. The meeting seat ID plays no part.

One [control-plane transaction](0024-one-atomic-control-plane-store.md) removes the person's hosted meetings and webinars, booking profiles, hours, event types, bookings, calendar connections and associated tasks. Removing a meeting also removes its invitee state. An attendee's email matches only a booking, never an unrelated host's manual meeting. For a future scheduled booking we run the cancellation command first, then queue a notice to the other person. The existing cancel command handles calendar work but sends no mail itself. When the attendee deletes, the host's calendar keeps its normal cleanup task.

The same transaction records the remaining work. A room owner record, an email and a Google request cannot share a database commit. The route waits only for the owner records, which are ours and must be gone before we report success. The meeting timer runs the notices and the calendar cleanup within seconds. An outage at a mail or calendar service therefore never stops a person from deleting their account. The timer retries each task after 30 seconds, then 2, 10 and 30 minutes, then 2 and 6 hours, and then drops it. So nothing of a deleted account stays in this queue for more than about nine hours of running time. Only the owner record task has no last attempt. A task lease prevents concurrent workers from settling each other's attempts. A lost delivery acknowledgement can cause a duplicate email. A task keeps only the fields its action needs. Calendar credentials keep their existing encryption at rest. Cleanup uses the original grant to remove tracked cancellation events and revoke access, then discards the credentials. A pending calendar insert can delay deletion until its lease expires.

Live calls continue with their existing participants and permissions until they leave or the room closes. Deletion removes the persisted owner and their recovery roles from their codes, including older file versions. A late write from the live room cannot restore the owner. The record carries `ownerForgotten` for that room only. An empty owner alone does not mean a deletion, since a guest-made code has none until someone books it. The next room at the code clears the mark, so a person who signs in again can own it again. The SFU keeps writer and generation information, pass expiry and unrelated participants' recovery state. It releases deleted schedules through its regular reconciliation.

## Provider access and limits

The iPhone sends the one-time Apple code in `X-Conclave-Apple-Code` on Apple social sign-in. After Better Auth verifies the identity token, the server exchanges the code with the app bundle ID and `APPLE_APP_CLIENT_SECRET`. If the web client ID is the bundle ID, the existing secret also works. The subject and audience must match before the refresh token goes into Better Auth's encrypted account cookie. Deletion revokes the current session's matching Apple grant with the original client credentials.

The app in the App Store sends no code, and Apple or our configuration can fail at any time. None of that may keep a person out of their account or stop them from deleting it. Without a usable grant the sign-in goes on, and the account cookie holds an Apple account with no refresh token. Deletion then succeeds and its `message` tells the person to remove Conclave in their Apple settings. It does the same when Apple refuses the revocation, since client secrets expire within six months.

The website can supply its encrypted local voice token. The server verifies its owner against the session and removes that copy at ElevenLabs. If ElevenLabs refuses, the account is still deleted and the message points to Voice messages, where the browser keeps the token. Better Auth has no database here and gives the same person a new user ID at each sign-in, so the token names its owner by a hash of the account email. Tokens made before this change name the user ID and still work within that sign-in. There is no server index of voices or grants held by other devices. Missing, unreadable or unrelated tokens cannot identify a copy. Other devices' sessions remain valid. Signing in again or using another session can create new records.

A failure at the SFU leaves the sign-in available for retry. Some data may already be gone. On success the server clears the current account and session cookies. It keeps the existing import history and deletion hashes and IDs to prevent restored legacy data from reappearing. Deletion does not edit unrelated hosts' invitations, existing recipient mail, local settings, saved copies, operational logs, support records, reports or backup archives. Those follow their own retention rules.
