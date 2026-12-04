# @conclave/ai

Provider adapters, the model registry and room AI settings for the web Worker, the transcript Worker and the SFU.

```bash
pnpm -C packages/ai run test
pnpm -C packages/ai run typecheck
```

## Rules

- Keys stay on trusted servers ([ADR 0003](../../docs/adr/0003-ai-credentials-stay-on-trusted-servers.md)). Import `@conclave/ai/server` and `@conclave/ai/room-server` only from server or Worker code; `@conclave/ai/models` is the browser-safe entry.
- A routed room reads its AI settings and keys only from the SFU that owns it (`fetchRoomAiEnvironment` in `src/room-server.ts`). Never fall back to a Worker's own account.
- No automatic provider or credential failover. An invalid model setting fails; the provider follows the model.
- Log provider failures through `describeAiError` (`src/errors.ts`), never the raw SDK error.
- Product code reaches a provider through `generateAiText` or `createAiTextSession` (`src/server.ts`) and never constructs an SDK client.
- Model families, budgets and defaults live only in `src/models.ts`. Discovery admits only known families ([ADR 0004](../../docs/adr/0004-ai-model-discovery-and-provider-adaptation.md)).

Tests that hold these rules: `test/room-server.test.ts`, `test/catalog.test.ts`, `test/errors.test.ts`, `test/providers.test.ts` and `apps/web/test/conclave-provider-routing.test.ts`.

## Configuration

Set provider keys, gateway URLs and `CONCLAVE_ASSISTANT_MODEL` on the SFU; routed web chat and notes use that profile. `AiEnvironment` in `src/models.ts` lists every variable.
