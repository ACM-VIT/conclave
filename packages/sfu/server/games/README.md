# Game runtime

Server-authoritative in-call games. Each file in `modules/` implements `GameModule` from `types.ts`; `engine.ts` runs it, and `../socket/handlers/gameHandlers.ts` sends `publicView` to the room and `playerView` to each player. The web renders games through `apps/web/src/app/components/games/registry.tsx` and `useGame`.

Use a game when the server must own rules, timers, scores or hidden information. A Yjs doc reaches every client in full, so use an app (`packages/apps-sdk/README.md`) when everyone may see and edit everything.

```sh
pnpm -C packages/sfu run new:game <kebab-id> "Display Name"
pnpm -C packages/sfu run test
pnpm run konsistent
```

`packages/sfu/test/game-module-contracts.test.ts` and `apps/web/test/game-renderer-registry.test.ts` check every game against the runtime contract. Add `packages/sfu/test/<module>.test.ts` for the game's own rules: illegal and host-only moves, timers, and what each player's view hides.

## Rules

- A game touches only its module, its renderer, the registries, `moves.ts` and its tests. Needing an edit in `engine.ts`, `gameHandlers.ts`, `types.ts`, `Room` or `GameProvider` means a runtime feature: build it for every game.
- Decode every payload into the module's move union with the `validation.ts` helpers; never trust client ids, choices, scores or phases. Check target ids with `requirePlayerTarget` and gate host moves with `ctx.isAdmin(move.playerId)`.
- Read time from `ctx.now`, never `Date.now()`.
- Advance rounds with `allActivePlayersActed` (or `createRoundLoop`), checked in `onMove` and in `onTick`. It skips seats in `ctx.reconnectingPlayers`, which stay in `ctx.activePlayers` because they keep their seat, so a round never waits on a disconnected seat. Never hand-roll it over `ctx.activePlayers`.
- The engine runs the tick that was due when a move arrived before it calls `onMove`, so a move after a deadline reaches the next phase, never the one that ran out.
- Never compute for more than a few milliseconds in a hook: every room waits. Return the work from `background`, run it in a worker, and read its result in `onTick` ([ADR 0060](../../../../docs/adr/0060-the-chess-bot-thinks-in-a-worker.md)).
- `publicView` reaches everyone, spectators included. Keep each secret in `playerView` until the phase reveals it. A per-player fact in `publicView` must be knowable by everyone now: "answered", not the answer.
- `spectatable` defaults to true, and then every non-player receives `playerView(state, anyId)`. A hidden-information game sets `spectatable: false` or makes `playerView` safe for any id.
- Treat `generateContent` output as untrusted: parse and sanitize it before `setup`. Provider keys never leave the SFU.
- Clients find themselves only by `useGame().userId` (the server's `selfId`); never derive player ids from email or session.
- `publicState` and `view` arrive separately; render a waiting state while `view` is null.
- Renderers read `pub` and `me` and call `move` through `createTypedMove` with the union in `apps/web/src/app/components/games/moves.ts`, kept equal to the server union. Never recompute rules or authoritative scores on the client.
- Tile resolvers (`registerTileResolver`) return a semantic `PlayerTileState` or null and read only fields the views expose; `resolveTileToneColor` picks colors, never game code. Tiles are live faces: low-opacity fills, a quiet cross for wrong, nothing that pulses or loops.
- `registerTileAction` returns null for the wrong phase, an invalid target or the player's own tile; the server still rejects bad moves.
- Before shipping, play it by hand with two participants and check the player, host and spectator views across a reconnect.
