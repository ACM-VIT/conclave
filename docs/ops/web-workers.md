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

Set AI provider keys and gateway URLs on the SFU; routed web chat and notes use that profile, and `AiEnvironment` in `packages/ai/src/models.ts` lists every variable. Both services in `docker-compose.sfu.yml` (and staging, which extends `sfu-a`) forward the provider keys, gateway URLs and `SFU_GAME_AI_*`, but not `CONCLAVE_ASSISTANT_MODEL`: to give the SFU a shared assistant model, add `CONCLAVE_ASSISTANT_MODEL: ${CONCLAVE_ASSISTANT_MODEL:-}` to the `environment` of `sfu-a` and `sfu-b`. Games default to `gpt-6-luna`; with only an Anthropic key, also set `SFU_GAME_AI_MODEL=claude-haiku-5-5`, or themed games fail with "Add a key for the selected model". Chat image uploads also need `OPENAI_API_KEY` (or a room key) on the SFU, or they fail. `CLOUDFLARE_AI_API_KEY` for the Clef decision models takes the form `ACCOUNT_ID:API_TOKEN`; a bare token counts as no Cloudflare credential.

## Telemetry

Web errors and call-quality events go to PostHog through `/ingest` on our own site, never straight from the browser. The SFU sends its own exceptions and game events. Every event turns off PostHog's location lookup. The browser's random ID lives only in the `conclave_telemetry_id` cookie, which ends 365 days after the last visit ([ADR 0044](../adr/0044-the-browser-telemetry-id-lives-only-in-our-cookie.md)).

| Where | Variable | Effect |
| --- | --- | --- |
| Web build | `NEXT_PUBLIC_POSTHOG_KEY` | Project key, a build variable where `cf:build` runs (Cloudflare Workers Builds, or your shell), never committed. Without it the browser sends nothing. `scripts/deploy-web-staging.sh` clears it. |
| Web server | `POSTHOG_INGEST_HOST` | PostHog host that `/ingest` forwards to, read at run time from the production `vars` in `apps/web/wrangler.jsonc`. Falls back to `NEXT_PUBLIC_POSTHOG_HOST`; with neither, `/ingest` answers 503. |
| Web dev | `NEXT_PUBLIC_POSTHOG_DEV=1` | Lets `next dev` send events. |
| Web deploy | `CI=true`, `POSTHOG_SOURCEMAPS_UPLOAD=1`, `POSTHOG_CLI_API_KEY`, `POSTHOG_CLI_PROJECT_ID`; optional `POSTHOG_CLI_HOST` (default `https://eu.posthog.com`) | `cf:build` uploads source maps only when all four are set (`apps/web/scripts/posthog-sourcemaps-policy.mjs`), and needs `posthog-cli` on `PATH`. Without it the upload warns and the deploy goes on without readable stacks. |
| SFU | `SFU_POSTHOG_KEY`; optional `SFU_POSTHOG_HOST` (default `https://eu.i.posthog.com`) | Put them in `packages/sfu/.env` on the VM; the next `deploy-sfu.sh` passes them to `sfu-a` and `sfu-b`. Without a key, or with `SFU_POSTHOG_ENABLED=0`, the SFU sends nothing. Staging reads only `STAGING_SFU_POSTHOG_KEY`. |

To roll the web Worker back to a checkout from before a Durable Object migration, build it with `node apps/web/scripts/worker-recovery.mjs <older checkout>/apps/web`, then run `pnpm -C apps/web cf:deploy` in that tree.

## Security headers

The CSP in `apps/web/src/lib/security-headers.ts` is report-only. Browsers post violations to `/api/csp-report`, which logs one `[csp-report]` line per report and answers 204. The route rate-limits through the `CSP_REPORT_RATE_LIMITER` binding in `apps/web/wrangler.jsonc`; a production Worker without it answers 503 and logs nothing, so silence means nothing until reports are proven to arrive. Static files skip the Worker and take their headers from `apps/web/public/_headers`. Allowlist a new external origin in `security-headers.ts`. `apps/web/src/instrumentation-client.ts` turns off the code zod generates at run time, which the CSP would report on every page.

Moving the CSP to enforcement:

1. Prove reports arrive: post a known report to the deployed Worker, expect `204`, and find its `[csp-report]` line in the Worker logs.

   ```bash
   curl -si -X POST https://conclave.acmvit.in/api/csp-report -H 'content-type: application/csp-report' \
     --data '{"csp-report":{"document-uri":"https://conclave.acmvit.in/","violated-directive":"script-src","blocked-uri":"https://example.com/probe.js"}}'
   ```

2. Wait two weeks, including a release, with no real-page `[csp-report]` lines (ignore browser extensions).
3. Rename the header to `Content-Security-Policy`, fold in `frame-ancestors`, keep `report-uri`, mirror the policy in the `/*` block of `apps/web/public/_headers`, and watch the logs for a day.

Dropping `'unsafe-inline'` from `script-src` needs per-request nonces from a Next `proxy.ts`, which returns 500 under workerd for requests with cookies.

## Transcript Worker

- Worker: `TRANSCRIPT_TOKEN_SECRET` (see Signing below) and the provider keys you use (`OPENAI_API_KEY`, `SARVAM_API_KEY`, `ANTHROPIC_API_KEY`). Every variable is in `Env` in `apps/web/transcript-worker/src/types.ts`; deployed tuning values are the `vars` in `apps/web/wrangler.transcript.jsonc`.
- SFU: `TRANSCRIPT_WORKER_URL` and a Worker-reachable `SFU_PUBLIC_URL` (or `SFU_INSTANCE_URL`) for each instance, set through `SFU_A_PUBLIC_URL` and `SFU_B_PUBLIC_URL` in `docker-compose.sfu.yml`. Signed transcript tokens carry it so the Worker can fetch a room's AI credentials from that SFU; without it, notes fail for rooms whose provider keys live on the SFU.
- Signing: the SFU signs transcript tokens with `TRANSCRIPT_TOKEN_SECRET` when it is set and with `SFU_SECRET` otherwise. `docker-compose.sfu.yml` passes `SFU_SECRET` and not `TRANSCRIPT_TOKEN_SECRET`, so with Compose set the Worker's `TRANSCRIPT_TOKEN_SECRET` to the SFU's `SFU_SECRET`; a different value makes the Worker reject every token.
- Provider socket rules: [ADR 0029](../adr/0029-one-sarvam-socket-per-turn.md) for Sarvam, [ADR 0081](../adr/0081-every-speaker-has-an-openai-stream.md) for OpenAI.

```bash
pnpm -C apps/web exec wrangler deploy --config wrangler.transcript.jsonc --dry-run
pnpm -C apps/web run transcript:deploy
```

## Scheduling Email Worker

Templates live in `packages/sfu/server/email/` (preview with `pnpm -C packages/sfu run email:dev`).

- Verify the sender (`SCHEDULING_EMAIL_FROM_EMAIL` in `apps/web/wrangler.scheduling-email.jsonc`) in Cloudflare Email Service.
- Worker: `pnpm -C apps/web exec wrangler secret put SCHEDULING_EMAIL_WORKER_SECRET --config wrangler.scheduling-email.jsonc`.
- SFU: `SCHEDULING_EMAIL_WORKER_URL` and the same `SCHEDULING_EMAIL_WORKER_SECRET`. Other settings are read in `packages/sfu/server/schedulingEmails.ts` and `packages/sfu/server/schedulingEmailReminders.ts`.
- Reports from a meeting go through the same Worker, so without the two variables above every report fails and the client offers the email address instead. `SCHEDULING_EMAIL_ENABLED=off` stops booking emails only. `REPORT_EMAIL_ADDRESS` on the SFU changes where reports go; the default is `REPORT_CONTACT_EMAIL` in `packages/meeting-core/src/report.ts`.

```bash
pnpm -C apps/web exec wrangler deploy --config wrangler.scheduling-email.jsonc --dry-run
pnpm -C apps/web run scheduling-email:deploy
```
