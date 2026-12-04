# Web Workers: secrets and deploys

`apps/web` deploys as the main Next.js Worker plus two Cloudflare Workers: `apps/web/transcript-worker/` and `apps/web/scheduling-email-worker/`.

## Main Worker

Set secrets with `pnpm -C apps/web exec wrangler secret put <NAME> --config wrangler.jsonc`.

| Variable | Use |
| --- | --- |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Optional shared assistant keys. Participants can bring their own. |
| `CONCLAVE_ASSISTANT_MODEL` | Shared assistant model. |
| `GITHUB_ISSUES_TOKEN`, `GITHUB_ISSUES_REPOSITORY` | Assistant issue creation (fine-grained token, Issues read and write). |
| `ELEVENLABS_API_KEY`, `TTS_VOICE_TOKEN_SECRET`, `ELEVENLABS_TTS_MODEL` | Voice cloning and `/tts`. Give `TTS_VOICE_TOKEN_SECRET` its own high-entropy value. |
| `BROWSER_PUBLIC_BASE_URL` or `BROWSER_HOST_ADDRESS` | Build-time; lets `frame-src` allow the shared-browser frame. |

Set AI provider keys, gateway URLs and `CONCLAVE_ASSISTANT_MODEL` on the SFU; routed web chat and notes use that profile, and `AiEnvironment` in `packages/ai/src/models.ts` lists every variable. Chat image uploads also need `OPENAI_API_KEY` (or a room key) on the SFU, or they fail.

## Telemetry

Web errors and call-quality events go to PostHog through `/ingest` on our own site, never straight from the browser. The SFU sends its own exceptions and game events.

| Where | Variable | Effect |
| --- | --- | --- |
| Web build | `NEXT_PUBLIC_POSTHOG_KEY` | Project key. Without it the browser sends nothing. |
| Web server | `POSTHOG_INGEST_HOST` | PostHog host that `/ingest` forwards to. Falls back to `NEXT_PUBLIC_POSTHOG_HOST`; with neither, `/ingest` answers 503. |
| Web dev | `NEXT_PUBLIC_POSTHOG_DEV=1` | Lets `next dev` send events. |
| Web deploy | `CI=true`, `POSTHOG_SOURCEMAPS_UPLOAD=1`, `POSTHOG_CLI_API_KEY`, `POSTHOG_CLI_PROJECT_ID`, `POSTHOG_CLI_HOST` | `cf:build` uploads source maps only when all are set (`apps/web/scripts/posthog-sourcemaps-policy.mjs`). |
| SFU | `SFU_POSTHOG_KEY`, `SFU_POSTHOG_HOST` | See `packages/sfu/server/analytics/settings.ts`. |

To roll the web Worker back to a checkout from before a Durable Object migration, build it with `node apps/web/scripts/worker-recovery.mjs <older checkout>/apps/web`, then run `pnpm -C apps/web cf:deploy` in that tree.

## Security headers

The CSP in `apps/web/src/lib/security-headers.ts` is report-only, so a missing origin shows up only as `[csp-report]` Worker logs. Static files skip the Worker and take their headers from `apps/web/public/_headers`. Move the CSP to enforcement only after two weeks of clean `[csp-report]` logs. Per-request nonces would need a Next `proxy.ts`, which returns 500 under workerd for requests with cookies.

## Transcript Worker

- Worker: `TRANSCRIPT_TOKEN_SECRET` (shared with the SFU) and the provider keys you use (`OPENAI_API_KEY`, `SARVAM_API_KEY`, `ANTHROPIC_API_KEY`). Every variable is in `Env` in `apps/web/transcript-worker/src/types.ts`; deployed tuning values are the `vars` in `apps/web/wrangler.transcript.jsonc`.
- SFU: `TRANSCRIPT_TOKEN_SECRET` and `TRANSCRIPT_WORKER_URL`.
- Sarvam socket rules: [ADR 0029](../adr/0029-one-sarvam-socket-per-turn.md).

```bash
pnpm -C apps/web exec wrangler deploy --config wrangler.transcript.jsonc --dry-run
pnpm -C apps/web run transcript:deploy
```

## Scheduling Email Worker

Templates live in `packages/sfu/server/email/` (preview with `pnpm -C packages/sfu run email:dev`).

- Verify the sender (`SCHEDULING_EMAIL_FROM_EMAIL` in `apps/web/wrangler.scheduling-email.jsonc`) in Cloudflare Email Service.
- Worker: `pnpm -C apps/web exec wrangler secret put SCHEDULING_EMAIL_WORKER_SECRET --config wrangler.scheduling-email.jsonc`.
- SFU: `SCHEDULING_EMAIL_WORKER_URL` and the same `SCHEDULING_EMAIL_WORKER_SECRET`. Other settings are read in `packages/sfu/server/schedulingEmails.ts` and `packages/sfu/server/schedulingEmailReminders.ts`.

```bash
pnpm -C apps/web exec wrangler deploy --config wrangler.scheduling-email.jsonc --dry-run
pnpm -C apps/web run scheduling-email:deploy
```
