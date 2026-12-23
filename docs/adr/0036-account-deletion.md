# 0036. Delete the signed-in person's data before clearing the session

- Status: Accepted
- Date: 2026-12-23

## Why deletion has its own endpoint

The web and phone apps post to `/api/auth/delete-user`. A Conclave session can last a year. Better Auth's built-in delete handler rejects it after a day, even when the person can still cancel bookings and delete their meetings. The account has no separate password or permanent account row.

We override only that handler. Better Auth still checks the origin and the authoritative session. The web server takes the verified email from the session. The loopback development sign-in is the only exception to verification. The existing confirmation identifies the signed-in person. This avoids another provider sign-in and keeps freshness checks on other endpoints. Anyone with control of a valid session can delete the account.

## What the SFU removes

The web server sends one POST to `/account/delete` with the configured SFU secret and the normalized email. The SFU uses its deployment namespace and its aliases. The caller cannot select an account, a tenant or an admin override. The meeting seat ID plays no part.

One [control-plane transaction](0024-one-atomic-control-plane-store.md) removes the person's hosted meetings and webinars, booking profiles, hours, event types, bookings, calendar connections and associated tasks. Removing a meeting also removes its invitee state. An attendee's email matches only a booking, never an unrelated host's manual meeting. For a future scheduled booking we run the cancellation command first, then queue a notice to the other person. The existing cancel command handles calendar work but sends no mail itself. When the attendee deletes, the host's calendar keeps its normal cleanup task.

The same transaction records the remaining work. A room owner record, an email and a Google request cannot share a database commit. The route waits for those tasks. The meeting timer retries outstanding tasks after a failure or a restart. A task lease prevents concurrent workers from settling each other's attempts. A lost delivery acknowledgement can cause a duplicate email. An unavailable or unconfigured scheduling mail service leaves a pending task. The task keeps the account email and only the fields its action needs until delivery. Calendar credentials keep their existing encryption at rest. Cleanup uses the original grant to remove tracked cancellation events and revoke access, then discards the credentials. A pending calendar insert can delay deletion until its lease expires.

Live calls continue with their existing participants and permissions until they leave or the room closes. Deletion removes the persisted owner and their recovery roles from their codes, including older file versions. A late write from the live room cannot restore the owner. The SFU keeps writer and generation information, pass expiry and unrelated participants' recovery state. It releases deleted schedules through its regular reconciliation.

## Provider access and limits

The iPhone sends the one-time Apple code in `X-Conclave-Apple-Code` on Apple social sign-in. After Better Auth verifies the identity token, the server exchanges the code with the app bundle ID and `APPLE_APP_CLIENT_SECRET`. If the web client ID is the bundle ID, the existing secret also works. The subject and audience must match before the refresh token goes into Better Auth's encrypted account cookie. Deletion revokes the current session's matching Apple grant with the original client credentials.

The website can supply its encrypted local voice token. The server verifies its owner against the session and removes that copy at ElevenLabs. There is no server index of voices or grants held by other devices. Missing, unreadable or unrelated tokens cannot identify a copy. Other devices' sessions remain valid. Signing in again or using another session can create new records.

Web cleanup failures leave the sign-in available for retry. Earlier successful steps can already have removed data. On success the server clears the current account and session cookies. It keeps the existing import history and deletion hashes and IDs to prevent restored legacy data from reappearing. Deletion does not edit unrelated hosts' invitations, existing recipient mail, local settings, saved copies, operational logs, support records, reports or backup archives. Those follow their own retention rules.
