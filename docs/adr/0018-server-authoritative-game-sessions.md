# 0018. Server-authoritative game sessions and projections

- Status: Accepted
- Date: 2026-11-22

## Context

In-call party games (Trivia, Imposter, Wordle, Chess and others) carry hidden information and scores people care about. Unlike the collaborative apps runtime, where the SFU is a plain Yjs relay and every client sees the same state, a game cannot trust clients with the whole state or with the clock.

Two timing rules have to hold for every module, so they live in the runtime rather than in each game. In the agent-docs ablation ([PR #342](https://github.com/ACM-VIT/conclave/pull/342)), all nine runs that built a new game on this runtime let a move after the deadline count, and three patched the runtime to stop waiting on disconnected seats and broke other games doing it. A dropped socket does not free its seat at once: the room holds it for the reconnect grace window (`disconnectGraceMs`, two minutes by default), and a phone that switches apps can drop its socket.

## Decision

- Canonical game state lives only on the SFU. Moves are validated on the server, and a module rejects an illegal move by throwing `GameMoveError`.
- `GameSession` is transport-agnostic. It applies moves, ticks and produces projections, and the handler layer decides delivery. Game modules are pure with respect to their state, and async work happens only in the content loader, the move-preparation hook and background work ([ADR 0060](0060-the-chess-bot-thinks-in-a-worker.md)).
- Each client receives projections: `publicView` is broadcast to the room, and `playerView` is emitted privately to one player's own socket. That private emit is the hidden-information boundary, so a player only ever receives their own view.
- Spectators (room members without a seat) receive a read-only projection only when the module sets `spectatable`. A module whose view would leak a secret turns it off: Imposter draws roles from the final lobby roster and its crew view carries the secret word, so it supports neither spectating nor mid-game seating.
- Every game snapshot carries the caller's canonical server id as `selfId`. Clients use it to find themselves in players, scoreboards and tiles, because the server can normalize identity (lowercased email, token session id) in ways a locally rebuilt id misses.
- The seed comes from `crypto`, so deals and shuffles are unpredictable to clients, and the seeded PRNG keeps a session replayable for debugging.
- Reaction times are measured from the server's go moment and the server's receive time, with a small server-owned latency allowance, so clients cannot forge the clock.
- Late joiners are seated only when a phase enters one of the phases in the module's `seatPendingJoinersOnPhaseEntry`. Round state is keyed by player id, missing means not acted, and a new player's score starts at zero.
- Before `GameSession.applyMove` hands a move to `onMove`, it runs the tick that was due when the move arrived (`receivedAt`, capped at now). A move after a deadline therefore lands in the next phase, or that phase rejects it with `GameMoveError`. It never counts in a phase whose time ran out just because the tick timer had not fired yet. The due time is the arrival time, not the apply time, so a move that arrived in time and then waited on an async `prepareMove` check still counts. A rejected move reports `changed` when that tick advanced the state, and the handler broadcasts it, so clients never miss the transition.
- While `holdTick` holds ticks for an in-time move that is still being checked, the pre-move tick is held too. The player making a move counts as connected, never in `ctx.reconnectingPlayers`, during that move's pre-move tick and `onMove`, because they were connected when it arrived. `prepareMove` has already let go of a judged answer by then, so otherwise the gate below could close the round on an answer that arrived in time while its player dropped into reconnect grace. The move is not handed to `holdTick`: holding the whole tick would also skip bookkeeping such as Long Shot pausing the fuse when the last opponent leaves. A module with `holdTick` must still compare `receivedAt` with its own deadline, as Long Shot does.
- A seat in reconnect grace stays in `ctx.activePlayers` and is also listed in `ctx.reconnectingPlayers`. It keeps its seat: it is dealt into the next round, keeps a role such as Wordle's setter, and Long Shot's absence rule does not forfeit it. Only waiting skips it. The socket layer passes `reconnectingIds` to `GameSession.updateRoomMembership` for every client whose socket is down or whose disconnect is pending.
- A collect phase advances early once every connected seat holder has acted. `allActivePlayersActed` is the one gate. It measures against `ctx.activePlayers`, never `ctx.players`, skips every seat in `ctx.reconnectingPlayers`, and needs at least one connected seat. A round therefore never waits on a disconnected seat, and still rides its deadline when everyone is away. A game checks the gate on every tick as well as on every action, because a seat can drop into grace after everyone else has acted and no further move will come. The shared round loop does this for its games. Trivia, Long Shot's dive together, Reaction, Imposter's vote and Zip's finish call the same gate from their own `onTick`. This rule once broke in every hand-rolled copy, which is why it lives in one place.
- Text options can hold private topic text, so public state omits them and a rematch uses defaults for them.
- Clients that predate `showWhen` simply show every option and still submit a valid configuration.
- Wordle: only the setter, who already knows the word, receives every contestant's live board. Contestants never receive each other's boards. In team modes the shared board is also sent as the player's own board, and is mirrored into the setter's `boards` list as one entry, so clients that only know solo Wordle still render it.

## Consequences

- A client bug can never reveal another player's secret, because the data never reaches it.
- Every new module has to decide `spectatable` and `seatPendingJoinersOnPhaseEntry` deliberately.
- `onMove` never sees a phase whose deadline passed before the move arrived, unless `holdTick` is holding the tick. A module does not need its own late-move check for that.
- `GameContext` requires `reconnectingPlayers`, so a hand-built context (tests, fixture scripts) has to say who is reconnecting.
- Turn logic that should pass over a disconnected seat still treats a seat in grace as present: Wordle relay turns and Long Shot's fuse holder wait out their turn timer on it. Wordle solo ends its round from its own roster, not the gate, so it waits out the round timer on a player who left. Revisit those if the waits show up in play.

## Alternatives considered

- **Running games as Yjs apps:** rejected because every client would hold the full state, including secrets.
- **Leaving late moves to each module's `onMove`:** every module would have to remember the check. Trivia did not, and none of the nine ablation games did.
- **Running the due tick at apply time:** a Long Shot answer that arrived in time but waited on the judge would land after the deadline and be rejected.
- **Dropping seats in grace from `ctx.activePlayers`:** every gate would skip them for free, but modules also deal rounds, pick roles and forfeit by that list. Wordle would leave a briefly disconnected player out of the round and replace a setter during a blip, Zip would give them no board, and Long Shot would forfeit every life 30 s after a dropped socket instead of 30 s after the grace window ends. A blip would cost a seat.
- **Counting a seat in grace as acted, without telling modules:** the gate still has to know who is in grace, so the engine has to expose it anyway, and modules could not tell a seat that acted from one that is away.

## Code

- `packages/sfu/server/games/types.ts`: `GameModule`, `GameContext`, `reconnectingPlayers`, `GameMoveError`, `spectatable`, `seatPendingJoinersOnPhaseEntry`, `selfId`, `showWhen`
- `packages/sfu/server/games/engine.ts`: `GameSession`, `applyMove`, `GameMoveResult`, `updateRoomMembership`, `seatPendingIfBoundary`
- `packages/sfu/server/games/roundLoop.ts`: `allActivePlayersActed`, `createRoundLoop`
- `packages/sfu/server/games/rng.ts`: `createSeed`, `createRng`
- `packages/sfu/server/games/modules/reaction.ts`
- `packages/sfu/server/games/modules/imposter.ts`: `everyoneVoted`
- `packages/sfu/server/games/modules/trivia.ts`: `everyoneAnswered`
- `packages/sfu/server/games/modules/longShot.ts`: `everyoneLocked`
- `packages/sfu/server/games/modules/zip.ts`: `allPlayersFinished`
- `packages/sfu/server/games/modules/wordle.ts`: `playerView`
- `packages/sfu/server/socket/handlers/gameHandlers.ts`: `broadcastGame`, `collectReconnectingIds`
- `packages/sfu/test/game-runtime-contracts.test.ts`: `describe("ADR 0018: ...")`
- `packages/sfu/test/game-move-handler.test.ts`
