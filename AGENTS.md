# Conclave

pnpm monorepo: `apps/web` (Next.js client), `apps/conclave-skip` (native app, Swift with Skip), `packages/sfu` (mediasoup SFU and game runtime), `packages/apps-sdk` (in-meeting apps), `packages/meeting-core` (shared contracts).

- Iterate with package scripts; finish with `pnpm check`, which CI runs on Linux along with `pnpm build`. When several run on one machine it waits for its turn and names the runs ahead, so leave it waiting.
- CI never builds the native app: for a change under `apps/conclave-skip`, run `pnpm native:gates`.
- Prove behaviour in a running stack (web `pnpm -C apps/web run dev` on :3000, SFU `pnpm -C packages/sfu run dev` on :3031), not only in tests, and report exactly what you verified and how. Show UI changes as screenshots.
- A local production web build joins the production SFU unless CONCLAVE_ALLOW_LOCAL_SFU_IN_PRODUCTION=1 is set.
- Code carries no comments; record a non-obvious why in an ADR under `docs/adr`.
- One concern per commit; name config and env changes in the pull request.
