# 0046. A session acts only as an address its provider verified

- Status: Accepted
- Date: 2026-12-23

## Context

Conclave has no user table. Admin rights, hosting, meeting codes, bookings, copied voices and account deletion are all keyed by the email in the session. The SFU trusts the email the web server sends it. Better Auth copies that email from the sign-in provider and marks it `emailVerified`, but no reader checked the mark. Production offers Google, Apple, Roblox and Vercel. A provider that passes on an address it never verified would have let someone act as that address, as an admin too.

Roblox gives no email. Better Auth then makes one up: `<account ID>@roblox.placeholder.invalid`, never verified. Those people join, host and schedule under it, and must keep doing so.

Two more facts shape the fix. Sessions last a year, so old ones must follow the rule as well. And Better Auth keeps users in the memory of one server, by email. An unverified sign-in that holds an address there makes the owner's own sign-in fail with "account not linked".

## Decision

`provenEmail` alone decides which address a session has proven. A verified address counts. Without one, the person is `<account ID>@<provider>.placeholder.invalid`, built from the encrypted account cookie of the same user and never from the address in the session. Without such a cookie there is no address.

- Every session reply passes through the `provenSessionEmail` plugin, which puts that address in `user.email`. Server code that calls `auth.api.getSession` and the browser both get it, so no route checks `emailVerified` itself.
- Account deletion reads the raw session, so it calls `provenEmail` directly.
- `signInAddress` applies the same rule at sign-in, so an unverified address never occupies its owner's place in memory.

The local development sign-in verifies nothing and keeps its typed address, only while the development runtime is on.

## Consequences

- A new route that reads the session cannot forget the check.
- Someone whose provider does not verify their email keeps working, under their provider identity. They do not see bookings made for the real address.
- With no address, a person can still join by user ID. They cannot own a meeting code, schedule, copy a voice or delete an account.
- A new provider needs `signInAddress` in `auth.ts`. If it is forgotten, the session is still safe, but the owner of an address can be locked out of one server for a while.
- We trust what Google, Apple and Vercel call verified.

## Alternatives considered

- **Check `emailVerified` in each route:** there are more than ten readers, and the next one would miss it.
- **Refuse unverified sign-ins:** Roblox never verifies, so its users could not sign in.
- **Accept any unverified `.placeholder.invalid` address:** a provider could pass on another account's made-up address.

## Code

- `apps/web/src/lib/proven-email.ts`: `provenEmail`, `provenSessionEmail`, `signInAddress`
- `apps/web/src/lib/auth.ts`
- `apps/web/src/lib/account-deletion.ts`
- `apps/web/test/proven-session-email.test.ts`
