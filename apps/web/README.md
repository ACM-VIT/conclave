# Conclave Web

Next.js client and API routes, plus two Cloudflare Workers: `transcript-worker/` and `scheduling-email-worker/`.

```bash
pnpm -C apps/web run dev
pnpm -C apps/web run test
pnpm -C apps/web run typecheck
pnpm -C apps/web run transcript:dev
pnpm -C apps/web run scheduling-email:dev
```

## Security headers

- Add every new external origin to `src/lib/security-headers.ts`. The CSP is report-only, so nothing else fails when one is missing.
- Static files skip the Worker and take their headers from `public/_headers`. Keep its HSTS, `nosniff` and `Referrer-Policy` in step with `src/lib/security-headers.ts`.
- Move the CSP to enforcement only after two weeks of clean `[csp-report]` Worker logs. Per-request nonces would need a Next `proxy.ts`, which returns 500 under workerd for requests with cookies.

## Main Worker

Set secrets with `pnpm -C apps/web exec wrangler secret put <NAME> --config wrangler.jsonc`.

| Variable | Use |
| --- | --- |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Optional shared assistant keys. Participants can bring their own. |
| `CONCLAVE_ASSISTANT_MODEL` | Shared assistant model. |
| `GITHUB_ISSUES_TOKEN`, `GITHUB_ISSUES_REPOSITORY` | Assistant issue creation (fine-grained token, Issues read and write). |
| `ELEVENLABS_API_KEY`, `TTS_VOICE_TOKEN_SECRET`, `ELEVENLABS_TTS_MODEL` | Voice cloning and `/tts`. Give `TTS_VOICE_TOKEN_SECRET` its own high-entropy value. |
| `BROWSER_PUBLIC_BASE_URL` or `BROWSER_HOST_ADDRESS` | Build-time; lets `frame-src` allow the shared-browser frame. |

AI provider rules are in [`packages/ai/README.md`](../../packages/ai/README.md); telemetry variables are in [`src/app/lib/telemetry.md`](./src/app/lib/telemetry.md). Chat image uploads also need `OPENAI_API_KEY` (or a room key) on the SFU, or they fail.

## Transcript Worker

- Worker: `TRANSCRIPT_TOKEN_SECRET` (shared with the SFU) and the provider keys you use (`OPENAI_API_KEY`, `SARVAM_API_KEY`, `ANTHROPIC_API_KEY`). Every variable is in `Env` in `transcript-worker/src/types.ts`; deployed tuning values are the `vars` in `wrangler.transcript.jsonc`.
- SFU: `TRANSCRIPT_TOKEN_SECRET` and `TRANSCRIPT_WORKER_URL`.
- Sarvam socket rules: [ADR 0029](../../docs/adr/0029-one-sarvam-socket-per-turn.md).

```bash
pnpm -C apps/web exec wrangler deploy --config wrangler.transcript.jsonc --dry-run
pnpm -C apps/web run transcript:deploy
```

## Scheduling Email Worker

Templates live in `packages/sfu/server/email/` (preview with `pnpm -C packages/sfu run email:dev`).

- Verify the sender (`SCHEDULING_EMAIL_FROM_EMAIL` in `wrangler.scheduling-email.jsonc`) in Cloudflare Email Service.
- Worker: `pnpm -C apps/web exec wrangler secret put SCHEDULING_EMAIL_WORKER_SECRET --config wrangler.scheduling-email.jsonc`.
- SFU: `SCHEDULING_EMAIL_WORKER_URL` and the same `SCHEDULING_EMAIL_WORKER_SECRET`. Other settings are read in `packages/sfu/server/schedulingEmails.ts` and `packages/sfu/server/schedulingEmailReminders.ts`.

```bash
pnpm -C apps/web exec wrangler deploy --config wrangler.scheduling-email.jsonc --dry-run
pnpm -C apps/web run scheduling-email:deploy
```
