# Contributing to Conclave

## Setup

1. Fork and clone the repository, then create a feature branch.
2. Install the Node.js and `pnpm` versions named by `engines` and `packageManager` in [`package.json`](./package.json).
3. Install dependencies:

```bash
pnpm install
```

Older Corepack and pnpm shims cannot launch the pinned pnpm's native executable. If your `pnpm` binary fails, install it with `npx get-pnpm <version>` or invoke it via `npm exec --yes --package=pnpm@<version> -- pnpm`, using the `packageManager` version.

### Toolchain Notes

- Type checking uses TypeScript 7 through the `@typescript/native` alias. The `typescript` alias keeps TypeScript 6 available for the scripts and tests that load the JavaScript compiler API (`import ts from "typescript"`). Oxlint's type-aware rules run on tsgolint, which ships its own TypeScript 7. Keep both aliases when upgrading dependencies.
- Conclave enforces a no-comments policy behind a ratchet (`pnpm run lint:comments`). When a choice needs explanation, write an ADR in [`docs/adr/`](./docs/adr/README.md) instead of a code comment.
- Android native builds require JDK 21 and Android SDK Platform 37.1 (`platforms;android-37.1`, which Skip compiles against). Google Sign-In on Android opens in a browser tab with the Android OAuth client ID ([ADR 0098](./docs/adr/0098-android-google-sign-in-opens-in-a-browser-tab.md)).

## Running Services Locally

Web client:

```bash
pnpm -C apps/web run dev
```

SFU media server:

```bash
pnpm -C packages/sfu run dev
```

Native iOS/Android package:

```bash
swift build --package-path apps/conclave-skip
swift test --package-path apps/conclave-skip
```

Optional shared browser service:

```bash
pnpm -C packages/shared-browser run dev
```

## Verification Gates

Run the root gate before requesting review:

```bash
pnpm check
```

While iterating on a single surface, run its local checks:

- Web: `pnpm -C apps/web run lint`, `pnpm -C apps/web run typecheck`, `pnpm -C apps/web run test`
- SFU: `pnpm -C packages/sfu run typecheck`, `pnpm -C packages/sfu run test`
- Apps SDK: `pnpm -C packages/apps-sdk run typecheck`, `pnpm -C packages/apps-sdk run check:apps`
- Shared browser: `pnpm -C packages/shared-browser run typecheck`, `pnpm -C packages/shared-browser run test`
- Native: `pnpm native:gates` (plus the iOS and release builds in [`docs/ops/native-builds.md`](./docs/ops/native-builds.md) when touching platform code)

## Apps SDK Changes

If your change adds an in-meeting app, game, or runtime capability, read these first:

- Apps (document and authority): [`packages/apps-sdk/README.md`](./packages/apps-sdk/README.md)
- Server-authoritative games: [`packages/sfu/server/games/README.md`](./packages/sfu/server/games/README.md)

Scaffold and validation commands:

```bash
pnpm -C packages/apps-sdk run new:app <id>
pnpm -C packages/apps-sdk run new:app <id> --runtime authority
pnpm -C packages/apps-sdk run check:apps
pnpm -C packages/apps-sdk run check:apps:fix
```

## Pull Requests

- Keep changes scoped to one problem. Avoid unrelated refactors in the same PR.
- Follow Conventional Commit titles (`feat:`, `fix:`, `chore:`, with optional scopes).
- State what changed, why, which surfaces are affected, and how you verified it locally.
- Link issues with `Fixes #<id>` when applicable.
- Attach screenshots or short recordings for UI changes.
- Update docs when commands, environment variables, workflows, or public APIs change.
- Call out known limitations or follow-up work explicitly.

## Issues and Security

- **Bugs:** include reproduction steps, expected vs actual behavior, OS/browser/device versions, and relevant logs or screenshots.
- **Feature requests:** describe the user problem, proposed behavior, alternatives considered, and expected UX impact.
- **Security:** do not disclose vulnerabilities publicly. Report them privately through the contact in [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).

Participation is governed by [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
