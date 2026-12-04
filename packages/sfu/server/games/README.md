# Game runtime (server-authoritative)

This is the **second app archetype** for Conclave, parallel to the collaborative
apps relay (`appsHandlers.ts` + Yjs). Where the apps relay is a dumb broadcaster
of a shared CRDT (every client converges on identical, fully-visible state), the
game runtime keeps canonical state **only on the server** and sends each client a
_projection_:

- `publicView` -> broadcast to the whole room (`game:state`)
- `playerView` -> emitted privately to a single player (`game:view`)

That split is what makes **hidden information** (secret roles, private words,
unrevealed answers) possible. A CRDT cannot hide anything from anyone.

## Pieces

| File | Role |
| --- | --- |
| `types.ts` | `GameModule` contract, wire payloads, `GameMoveError` |
| `validation.ts` | reusable move decoders/validators (`payloadField`, `requireInt`, `requireString`, `requireOneOf`, `requirePlayerTarget`) |
| `config.ts` | option schema defaults + `normalizeConfig` for untrusted host config |
| `rng.ts` | seeded PRNG (server-only randomness for shuffles/deals) |
| `roundLoop.ts` | shared round/phase driver + `allActivePlayersActed` liveness gate (advance early once every connected seat acted; seats in reconnect grace never block it), checked on every action and every tick |
| `aiContent.ts` | optional OpenAI generated prompt primitive |
| `engine.ts` | `GameSession` owns authoritative state, applies moves, projects views; `applyMove` first runs the tick that was due when the move arrived; `prepareMove` runs a module's optional async move check (decision models) before `applyMove` |
| `registry.ts` | maps `gameId` to module |
| `modules/*.ts` | the games themselves (pure reducers) with exported typed move unions |
| `../socket/handlers/gameHandlers.ts` | socket wiring: validation, broadcast loop, per-player emit, game votes, PostHog lifecycle analytics |
| `../analytics/posthog.ts` | opt-in server-side product analytics (enabled only when `SFU_POSTHOG_KEY` is set) |

The session/tick timer is owned by `Room` (`room.gameSession`, `room.gameTickTimer`)
and torn down in `Room.close()` via `clearGame()`.

## Socket contract

| Event | Dir | Ack | Purpose |
| --- | --- | --- | --- |
| `game:list` | c->s | yes | available games catalog (options, player bounds, leaderboard flag) |
| `game:start` | c->s | yes | admin starts a game with validated config (snapshots current participants as players); replaces a finished session, which is the rematch path |
| `game:move` | c->s | yes | a player submits a move, decoded against the module's typed move union |
| `game:end` | c->s | yes | admin ends the game |
| `game:getState` | c->s | yes | public state + your private view + active vote + `selfId` (reconnect/late join) |
| `game:state` | s->room | no | public projection on every change (includes host `config` for rematch) |
| `game:view` | s->player | no | **private** projection (hidden-info boundary) |
| `game:snapshot` | s->client | no | targeted join/reconnect snapshot: active game, private view, vote, and `selfId` |
| `game:ended` | s->room | no | game cleared |
| `game:vote:open` | c->s | yes | host opens a vote on which game to play |
| `game:vote:cast` | c->s | yes | player votes for a candidate game |
| `game:vote:cancel` | c->s | yes | host cancels the vote |
| `game:vote` | s->room | no | live vote state |

`selfId` is the caller's canonical player id. Clients must match themselves against it instead of rebuilding identity locally (email casing and session ids are normalized server-side).

## Adding a game

Full contributor guide: `packages/apps-sdk/docs/guides/add-a-game.md`.

1. Create `modules/<id>.ts` exporting a `GameModule<YourState>`:
   - `generateContent(ctx)`: optional async content loader for prompts,
     questions, or word sets. Use `generateStructuredGameContent` from
     `aiContent.ts` and validate the returned object before using it.
   - `setup(ctx)`: build initial state with `ctx.rng` (seeded) and `ctx.players`.
     Generated content is available as `ctx.content`; keep a local fallback so
     rooms still start when AI is disabled or unavailable.
   - `onMove(state, move, ctx)`: return next state; `throw new GameMoveError(...)`
     to reject. Gate admin-only moves with `ctx.isAdmin(move.playerId)`.
     Use helpers from `validation.ts` for common payload checks such as selecting
     another player.
   - `onTick(state, ctx)` + `tickMs`: for deadlines/countdowns (return the same
     reference to signal "no change"). The engine runs the tick that was due
     when a move arrived before it calls `onMove`, so a move after a deadline
     reaches the next phase, never the one that ran out.
   - Gate "everyone has acted" with `allActivePlayersActed` (or
     `createRoundLoop`), on every action and every tick. It skips seats in
     `ctx.reconnectingPlayers`, which stay in `ctx.activePlayers` because they
     keep their seat. Never hand-roll it over `ctx.activePlayers`.
   - `getPhase(state)`: coarse label for the host UI.
   - `publicView(state, ctx)`: **must not leak secrets**. Include `ctx.now` as
     `serverNow` if you use deadlines so clients can run a skew-free countdown.
   - `playerView(state, playerId, ctx)`: this player's private slice.
2. Register it in `registry.ts`.
3. Add a web renderer in `apps/web/src/app/components/games/` and route it in
   `apps/web/src/app/components/games/registry.tsx`. The renderer is pure
   presentation: it reads the two views and calls `move(type, payload)`. It
   holds **no** game logic.

## Current games

- `trivia`: Kahoot/Deezer-style timed quiz; speed-weighted scoring; projects
  per-player tile status (answered, correct, points) for the video-tile overlay.
- `long-shot`: typed-answer dive game where rarer correct answers sink you
  deeper (10 m per point, 7 prompts reach at most 7,000 m). Answers are matched
  (aliases, small typos) against curated lists in six tiers: obvious (10),
  cliche (15, the famous "obscure" pick), solid (30), rare (60), long shot (85)
  and one designated pearl per prompt (100). Two modes: dive together (each
  prompt shows for a 3 s countdown, then 25 s to land one accepted answer,
  retrying freely; the result names the depth band reached) or last one under
  (pass a hidden, random 10-30 s fuse by naming unused answers, topped back up
  to 8 s on a pass; whoever holds it when it pops loses a heart, every 600
  points earns a heart up to five, last diver under wins; 2+ players).
  When the room has a decision model (Answer judging), answers missing from the
  list are judged through the engine's async `prepareMove` hook: the model checks
  correctness, safety, aliases of listed answers, repeats, and rarity on the tier
  scale. Verdicts are cached per game session, capped per player per prompt and per game,
  bound to the exact text they judged, and never accepted from the client. Topic
  prompts from the LLM are checked the same way before the game starts.
- `bluff`: Fibbage-style fake-answer game.
- `would-you-rather`: room split prompts with no wrong answer.
- `most-likely-to`: player-target voting prompts; tiles are tappable ballots.
- `reaction`: server-timed reflex game.
- `imposter`: Spyfall-style social deduction; exercises the hidden-info path
  (imposter and crew receive different `playerView`s); tiles are tappable
  ballots during the accusation vote.
- `wordle`: five-letter word game with a random or player-set word. The `mode`
  option picks `solo` (everyone races on a private board), `relay` ("Take
  turns": one shared public board, teammates guess in rotation on a
  `turnSeconds` timer, with a `passTurn` move; a guesser who drops keeps the
  turn for a 5 s grace window before it moves on) or `huddle` ("All together":
  one shared board, anyone on the team guesses at any time). Team modes expose
  the board as `publicView.team` and mirror it into the private view's
  `myGuesses`/`canGuess` (and the setter's `boards`) so older renderers still
  work.

Trivia, Long Shot, Bluff, Would You Rather, Most Likely To, and Imposter can generate fresh
content from the host's topic input when OpenAI is configured.

## Beyond the dock

Games are not limited to the docked panel. The web client binds game state to
the participant video tiles (rank chips, locked-in checks, correct washes,
winner crowns, eliminated scrims, tap-to-vote). The contract lives in the apps
SDK; see `packages/apps-sdk/docs/reference/tile-adornments.md`. Server modules
participate by exposing non-secret per-player facts in `publicView` (see
trivia's `tiles` map for the pattern).

## Analytics

When `SFU_POSTHOG_KEY` is set, `gameHandlers.ts` captures a server-side
lifecycle event per transition (`game_started`, `game_finished`, `game_ended`,
and the vote events), grouped by room, with a per-play instance id. No player
names or user content are ever sent; the free-text topic reduces to a
`has_topic` boolean. With no key set, nothing is constructed or sent.

## OpenAI content

The primitive uses the shared AI provider boundary with OpenAI or Anthropic
and strict JSON-schema output:

- modules opt in with `generateContent`
- socket handlers stay generic
- JSON schema constrains the model response
- each module still validates and sanitizes the object
- local banks are available with an empty topic when no text key is configured
- generation errors keep setup open with an actionable error

Config:

```bash
OPENAI_API_KEY=...
SFU_GAME_AI_TIMEOUT_MS=25000
SFU_GAME_AI_ENABLED=1
SFU_GAME_AI_WEB_SEARCH_ENABLED=1
SFU_GAME_AI_WEB_SEARCH_CONTEXT_SIZE=low
```

The default model is `gpt-6-luna`. Set `SFU_GAME_AI_MODEL` to a registered
Claude model and provide `ANTHROPIC_API_KEY` to use Anthropic instead. Provider
clients and model defaults live in [`@conclave/ai`](../../../ai/README.md). The
room's selected model and shared key take part in the same resolution. Keys
shared from Chat, Notes, or Room AI settings are available to games; public
room state contains availability and contributor metadata only.

Game output defaults to 32,768 tokens and Claude research defaults to 16,384.
Room AI settings controls the model, output/research budgets, timeout, search,
reasoning and custom instructions independently for each feature. Provider model
limits still apply. A truncated research scratchpad can feed the final pass;
final output must complete and pass the game's parser. Both passes share the
configured deadline (10 minutes by default, up to 30 minutes). The client game
acknowledgement allows that maximum plus a short transport grace period.

Web search is enabled by default through the Responses API `web_search` tool.
The default context size is `low` to keep game startup responsive. Responses
are not stored by OpenAI, and every generated object is constrained by the
game's strict JSON schema and then validated again by the game module.

Live smoke test:

```bash
OPENAI_API_KEY=... pnpm -C packages/sfu run test:game-ai
```

## Known gaps / next

- Seats are still snapshotted at start: a disconnected player keeps their seat,
  score, and results-board row, and a late joiner can only watch. Round
  progression does not stall on absentees or on seats in reconnect grace
  (`allActivePlayersActed`), but there is no "join next round" path yet.
- One game per room at a time (mirrors the single-`activeAppId` apps model).
- Authoritative state lives only in memory; an SFU restart kills a live game
  with no recovery snapshot.
- Tile binding is visual and vote-input only so far; phase-based mute and
  spotlight driving is still open.
