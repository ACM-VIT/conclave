# 0060. The chess bot thinks in a worker

- Status: Accepted
- Date: 2026-12-25

## Context

The hard chess bot searches for up to 400 ms per move. The search ran inside the game tick, on the SFU's main loop, so chat, joins and controls in every room waited for it. With one hard game the longest stall was 461 ms, and with four at once it was 1,382 ms. The production SFU has 2 cores and 4 GB of memory.

## Decision

- A game module may ask for background work. `GameModule.background` looks only at the state and returns a key and a function, or null. `GameSession` starts the work when the key appears, and passes the result to every later `onTick` while the state still asks for the same key. Work for another key, a finished game or a closed session is aborted and its result dropped. The state changes only in `onMove` and `onTick`, as before. Work that throws arrives as `null`.
- The chess bot asks for its move as soon as its turn starts, so the search runs during the pause the bot makes before it moves. The key holds the ply, the turn's random seed and the position.
- One worker per SFU process answers every bot, one question at a time. It starts with the first question and stops after five minutes without one. It has the same node and time budget as before.
- A worker that crashes, or takes more than 2 s for one question, is replaced, and that question is answered with `null`. A worker that cannot start answers `null` to everyone waiting.
- The game, not the worker, guards the bot's clock. On `null`, or 2 s after the move was due (a tenth of the bot's remaining time if that is less, and never past the last tick before its clock runs out), the bot plays `pickQuickMove`: the best position after one move, with no search. It takes a few milliseconds on the main loop.
- The search makes every move through `withMove`, which takes it back even when the budget stops the search, so the board is always the position it was given.

## Consequences

- When many hard bots move at the same moment they queue, as they did on the main loop, and one that would wait too long plays a quick, weaker move.
- The worker adds about 50 MB while bot games are being played.
- The worker is unreferenced and holds nothing that must be saved, so shutdown and draining do not wait for it.
- Files the worker loads use the `#games/` imports of `packages/sfu/package.json`. A relative `.js` import works in the built image, where tsx loads the worker, but not under Vitest, where Node strips the types itself.

## Alternatives considered

- **Splitting the search into slices on the main loop:** rejected. The other rooms would still pay for every slice, and the 400 ms budget would cover less searching on a busy server.
- **Sharing the app document pool ([`pool.ts`](../../packages/sfu/server/apps/documents/pool.ts)):** rejected. It keeps documents loaded in its workers and rebuilds them after a crash. A chess question carries everything it needs, and a long search would hold up document edits.
- **A worker per game:** rejected. Two cores also carry the media workers.
- **Broadcasting the move when the search ends, outside the tick:** rejected. It would add a second path that changes game state, and the bot waits longer than its search anyway.

## Code

- `packages/sfu/server/games/types.ts`: `GameBackgroundTask`, `GameBackgroundResult`
- `packages/sfu/server/games/engine.ts`: `GameSession`
- `packages/sfu/server/games/chessThinker.ts`: `createChessThinker`
- `packages/sfu/server/games/chessWorker.ts`
- `packages/sfu/server/games/chessBot.ts`: `withMove`, `searchMove`, `pickQuickMove`
- `packages/sfu/server/games/modules/chess.ts`: `scheduleBot`, `BOT_PATIENCE_MS`
- `packages/sfu/test/chess-thinker.test.ts`
- `packages/sfu/test/game-engine.test.ts`: `ADR 0060: background work`
