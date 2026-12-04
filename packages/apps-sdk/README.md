# @conclave/apps-sdk

Web runtime for in-meeting apps: Yjs document apps synced through the SFU (`defineApp`, `useAppDoc`), server-authoritative apps (`defineAuthority`, `useAuthority`), and the client side of games (`useGame`). The native app reimplements this wire in `apps/conclave-skip` and never imports the package, so a wire change needs a native change too.

```sh
pnpm -C packages/apps-sdk run new:app <id> [--runtime authority]
pnpm -C packages/apps-sdk run check:apps
pnpm -C packages/apps-sdk run typecheck
pnpm -C packages/apps-sdk run test:scripts
```

Read `src/apps/wheel` for a document app, `src/apps/polls` for an authority app, and `src/apps/dev-playground` to prototype. The web host lists document apps in `MEETING_APPS` (`apps/web/src/app/meets-client.tsx`) and authority panels in `apps/web/src/app/components/MeetsMainContent.tsx`. Games live in `packages/sfu/server/games/README.md`.

## Where state belongs

- State participants must not forge or read (ballots, hidden answers, draws, one per person): an authority app, or a game when it has turns, timers and scores. A Yjs doc reaches every client in full and any unlocked editor can rewrite it.
- Shared content that must survive a reconnect: the Yjs doc.
- Cursors and selections: awareness (`useAppPresence`), never canonical content.
- UI toggles: React state.

## Document apps

- Treat `locked && !isAdmin` as read-only: disable edit controls, keep showing live state and presence, and never show a write the SFU will drop. Show app controls only to admins and lock state to everyone.
- Read and write only the doc `useAppDoc` returns; a second `Y.Doc` never syncs.
- Pass `AppsProvider` a module-level array of definitions; a new array each render churns its callbacks.
- For timers, store start and pause times and derive the remaining time locally; never write per tick.
- Key `documents.writeOnce` by the specific change (`result:<spinId>`). Inside `write`, re-check on the copy it is given the state the write was decided against: it may run late.
- Smoke test with two browsers: edit in both, reload one, lock, close and reopen, reconnect. Content converges and locked non-admin edits drop.

## Authority apps

- Enforce one per person with `insertIfAbsent` under `key(..., ctx.subject)`; never check, then put. Set `identity: "any"` only on actions that do not rest on one per person, such as host controls. One per person means one per verified subject: separately issued guest passes may be one human, so promise nothing stronger.
- Key child rows under their parent and drop them with `tx.clear(prefix)`; per-row delete loops exceed the transaction budget.
- In `onTimer`, recheck the phase or round first; a timer for a round that moved on does nothing.
- View `owner` and `project` must be pure functions of the row: a merge commits the results they returned when it was staged.
- `mergeSubjects` must leave what one person would hold after doing the surviving actions in order. The earlier of two one-per-person actions survives; the later of two writes to one row survives; caps are reapplied in action order against the state at that moment; counts, tallies and leaderboards are rebuilt from survivors; a cross-subject undo cannot be replayed, so both effects stay. Order rows by `nextActionOrder`, never by time. Read only the two subjects' rows so the cost never grows with the room. Prove both with `mergeAgainstOnePerson` and `mergeCost` in `packages/sfu/test/authority/merge-check.ts`.
- Modules are trusted, so nothing stops a projection reaching the wrong role. Test every app with `packages/sfu/test/authority/harness.ts`, asserting what each audience sees and that a canary private value never leaks.
- Hold an optimistic UI flag only until `state.revision` reaches the revision the action's answer named.
- Authority state lives only in SFU memory; a restart or a recreated room loses it. Never promise durability.
- Authority apps, Polls and meeting Q&A included, run only on SFUs started with `SFU_APPS_AUTHORITY_ENABLED=1`; the value is read at startup, so restart after changing it. With it off the SFU answers the capability request with `unsupported` and the web client lists those apps as "Needs a server update".
- Flush timing follows room activity, a known and accepted timing leak. A fixed tick was rejected for latency; revisit that decision before adding one.
- Show an authority app only when the capabilities answer offers it, and a sign-in prompt when `needsIdentity` lists the action. Panel apps (polls, Q&A) are a local selection beside the stage, never stage state. A native client matches `src/sdk/authority/client.ts` exactly.
