# @conclave/meeting-core

Shared meeting contracts and pure domain logic used by `apps/web` and `packages/sfu`; the native app mirrors what it needs in Swift and tests it there.

```sh
pnpm -C packages/meeting-core run test
pnpm -C packages/meeting-core run typecheck
```

Only pure, platform-free logic and shared contracts go here. UI, transports, side effects and environment constants stay in the apps.
