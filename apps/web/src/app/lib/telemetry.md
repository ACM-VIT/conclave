# Telemetry

Web errors and call-quality events go to PostHog through `/ingest` on our own site, never straight from the browser. The SFU sends its own exceptions and game events.

## Configuration

| Where | Variable | Effect |
| --- | --- | --- |
| Web build | `NEXT_PUBLIC_POSTHOG_KEY` | Project key. Without it the browser sends nothing. |
| Web server | `POSTHOG_INGEST_HOST` | PostHog host that `/ingest` forwards to. Falls back to `NEXT_PUBLIC_POSTHOG_HOST`; with neither, `/ingest` answers 503. |
| Web dev | `NEXT_PUBLIC_POSTHOG_DEV=1` | Lets `next dev` send events. |
| Web deploy | `CI=true`, `POSTHOG_SOURCEMAPS_UPLOAD=1`, `POSTHOG_CLI_API_KEY`, `POSTHOG_CLI_PROJECT_ID`, `POSTHOG_CLI_HOST` | `cf:build` uploads source maps only when all are set (`apps/web/scripts/posthog-sourcemaps-policy.mjs`). |
| SFU | `SFU_POSTHOG_KEY`, `SFU_POSTHOG_HOST` | See `packages/sfu/server/analytics/settings.ts`. |

To roll the web Worker back to a checkout from before a Durable Object migration, build it with `node apps/web/scripts/worker-recovery.mjs <older checkout>/apps/web`, then run `pnpm -C apps/web cf:deploy` in that tree.

## Rules

- Every event and field is listed in `telemetry-schema.ts` (browser and `/ingest`) or `packages/sfu/server/analytics/outbound.ts` (SFU). Anything unlisted is dropped. Values are enums, constants, bounded numbers or ids we generate, never free text. `apps/web/test/telemetry-privacy.test.ts` and `packages/sfu/test/analytics-outbound.test.ts` hold this.
- After editing `telemetry-outbox.ts` or its model, run `pnpm -C apps/web test:outbox-model:extended` and add any seed that finds a new bug to `REGRESSION_SEEDS` in `apps/web/test/support/outbox-sim-cases.ts`.
