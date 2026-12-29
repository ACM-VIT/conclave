# 0044. The browser telemetry ID lives only in our cookie

- Status: Accepted
- Date: 2026-12-23

## Context

The privacy policy says the website keeps a random ID in a cookie for up to a year after the last visit. posthog-js 1.453.1 cannot keep that promise with any of its own stores:

- `localStorage+cookie`, the default, also writes the ID to localStorage, which never expires. After the cookie ends, the next visit copies the old ID back into a new one.
- `cookie` falls back to `localStorage+cookie` when the browser refuses cookies. It also saves everything the SDK remembers, including the full address of the first page and of each session's first page, which carries the meeting code.

## Decision

posthog-js runs with `persistence: "memory"`. `startVisit` keeps the ID in our own `conclave_telemetry_id` cookie, renews it for 365 days on each page load, and hands it to the SDK as `bootstrap.distinctID`. It also deletes every `ph_*_posthog` entry in localStorage and cookies.

## Consequences

- The cookie holds one uuid and nothing else, and goes only to our own host, not to its sibling subdomains.
- Nothing a script leaves in the SDK's stores can reach an event, because the SDK no longer reads them.
- A browser that refuses cookies gets a new ID on every page load.
- PostHog's `$session_id` and `$window_id` start again on every page load and are not shared between tabs. `call_id` still ties a call's events together.
- The outbox still saves unsent events, each with the ID, in localStorage. The next page load drops any that are too old, and an ID is never read back from them.

## Alternatives considered

- **`persistence: "cookie"`:** the fallback and the stored addresses above.
- **Deleting the localStorage copy after each SDK write:** the SDK writes on every event, so a copy would exist most of the time.

## Code

- `apps/web/src/app/lib/telemetry-visitor-id.ts`: `startVisit`
- `apps/web/src/app/lib/telemetry.ts`: `initPostHog`
- `apps/web/test/telemetry-visitor-id.test.ts`
