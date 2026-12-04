import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameSession } from "../server/games/engine.js";
import { triviaModule } from "../server/games/modules/trivia.js";
import { createRoundLoop } from "../server/games/roundLoop.js";
import { GameMoveError, type GameModule, type GamePlayer } from "../server/games/types.js";

type Phase = "lobby" | "ready" | "pick" | "reveal" | "results";

type State = {
  phase: Phase;
  round: number;
  deadline: number;
  picks: Record<string, number>;
};

const READY_MS = 2_000;
const PICK_MS = 10_000;
const REVEAL_MS = 3_000;
const ROUNDS = 2;
const T0 = 1_800_000_000_000;

const enterPick = (state: State, now: number, round: number): State => ({
  ...state,
  phase: "pick",
  round,
  picks: {},
  deadline: now + PICK_MS,
});

const loop = createRoundLoop<State>({
  getPhase: (state) => state.phase,
  getDeadline: (state) => state.deadline,
  withDeadline: (state, deadline) => ({ ...state, deadline }),
  collectPhases: [
    {
      name: "pick",
      hasActed: (state, playerId) => state.picks[playerId] !== undefined,
      onEnter: (state, ctx) => enterPick(state, ctx.now, state.round),
    },
  ],
  reveal: {
    name: "reveal",
    onEnter: (state, ctx) => ({ ...state, phase: "reveal", deadline: ctx.now + REVEAL_MS }),
  },
  isLastRound: (state) => state.round + 1 >= ROUNDS,
  startNextRound: (state, ctx) => enterPick(state, ctx.now, state.round + 1),
  toResults: (state) => ({ ...state, phase: "results", deadline: 0 }),
});

const roundModule: GameModule<State> = {
  id: "contract-round",
  name: "Contract Round",
  description: "A round-loop game that exercises the runtime contract",
  minPlayers: 1,
  maxPlayers: 8,
  tickMs: 250,
  setup: () => ({ phase: "lobby", round: 0, deadline: 0, picks: {} }),
  onMove(state, move, ctx) {
    if (move.type === "start") {
      if (state.phase !== "lobby") throw new GameMoveError("Already running");
      return { ...state, phase: "ready", deadline: ctx.now + READY_MS };
    }
    if (move.type === "pick") {
      if (state.phase !== "pick") throw new GameMoveError("Picks are closed");
      const picks = { ...state.picks, [move.playerId]: Number(move.payload) };
      return loop.recordAction({ ...state, picks }, ctx);
    }
    throw new GameMoveError(`Unknown move: ${move.type}`);
  },
  onTick(state, ctx) {
    if (state.phase === "ready") {
      return ctx.now >= state.deadline ? enterPick(state, ctx.now, 0) : state;
    }
    return loop.tick(state, ctx);
  },
  getPhase: (state) => state.phase,
  publicView: (state) => ({ round: state.round, picks: state.picks }),
  playerView: () => ({}),
  isFinished: (state) => state.phase === "results",
};

const players: GamePlayer[] = [
  { id: "p1", name: "Player One" },
  { id: "p2", name: "Player Two" },
  { id: "p3", name: "Player Three" },
];

const newSession = (): GameSession =>
  new GameSession({
    module: roundModule,
    players,
    adminIds: ["p1"],
    hostId: "p1",
    seed: 7,
  });

const startedInPick = (): GameSession => {
  const session = newSession();
  expect(session.applyMove("p1", "start", null)).toEqual({ ok: true });
  vi.setSystemTime(T0 + READY_MS);
  expect(session.tick()).toBe(true);
  expect(session.getPublicState().phase).toBe("pick");
  return session;
};

const pickDeadline = T0 + READY_MS + PICK_MS;

describe("ADR 0018: a move is applied after the tick that was due when it arrived", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects a move that arrives after the deadline when the next phase does not take it", () => {
    const session = startedInPick();
    vi.setSystemTime(pickDeadline + 1);

    const result = session.applyMove("p2", "pick", 1);

    expect(result).toEqual({ ok: false, error: "Picks are closed", changed: true });
    const state = session.getPublicState();
    expect(state.phase).toBe("reveal");
    expect(state.view).toMatchObject({ picks: {} });
  });

  it("lands a move that arrives after the deadline in the next phase when that phase takes it", () => {
    const session = newSession();
    expect(session.applyMove("p1", "start", null)).toEqual({ ok: true });
    vi.setSystemTime(T0 + READY_MS + 1);

    expect(session.applyMove("p2", "pick", 1)).toEqual({ ok: true });

    const state = session.getPublicState();
    expect(state.phase).toBe("pick");
    expect(state.view).toMatchObject({ round: 0, picks: { p2: 1 } });
  });

  it("counts a move that arrived before the deadline even when it is applied after it", () => {
    const session = startedInPick();
    vi.setSystemTime(pickDeadline + 500);

    expect(session.applyMove("p2", "pick", 1, { receivedAt: pickDeadline - 1 })).toEqual({ ok: true });

    const state = session.getPublicState();
    expect(state.phase).toBe("pick");
    expect(state.view).toMatchObject({ picks: { p2: 1 } });
  });

  it("reports an unchanged state when a rejected move found no tick due", () => {
    const session = startedInPick();

    expect(session.applyMove("p2", "unknown", null)).toEqual({
      ok: false,
      error: "Unknown move: unknown",
      changed: false,
    });
  });

  it("rejects a move with Game has ended when the due tick finishes the game", () => {
    const session = startedInPick();
    for (const player of players) expect(session.applyMove(player.id, "pick", 1).ok).toBe(true);
    vi.setSystemTime(pickDeadline);
    expect(session.tick()).toBe(true);
    vi.setSystemTime(pickDeadline + REVEAL_MS);
    expect(session.tick()).toBe(true);
    for (const player of players) expect(session.applyMove(player.id, "pick", 1).ok).toBe(true);
    const lastReveal = Date.now() + REVEAL_MS;
    expect(session.tick()).toBe(true);
    vi.setSystemTime(lastReveal + 1);

    expect(session.applyMove("p2", "pick", 1)).toEqual({ ok: false, error: "Game has ended", changed: true });
    expect(session.isFinished()).toBe(true);
  });

  it("rejects a Trivia answer that arrives after the question deadline", () => {
    const session = new GameSession({
      module: triviaModule,
      players,
      adminIds: ["p1"],
      hostId: "p1",
      config: { questions: 3, pace: "normal" },
      seed: 7,
    });
    expect(session.applyMove("p1", "start", null)).toEqual({ ok: true });
    const view = session.getPublicState().view as { deadline: number };
    vi.setSystemTime(view.deadline + 1);

    const result = session.applyMove("p2", "answer", { choice: 0 });

    expect(result).toEqual({ ok: false, error: "Not accepting answers right now", changed: true });
    expect(session.getPublicState().phase).toBe("reveal");
  });
});
