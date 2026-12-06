import { describe, expect, it } from "vitest";
import { zipModule } from "../server/games/modules/zip.js";
import type { GameContext, GamePlayer, GameRng } from "../server/games/types.js";

const players: GamePlayer[] = [
  { id: "host", name: "Host" },
  { id: "alice", name: "Alice" },
  { id: "bob", name: "Bob" },
];

const rng = (pickIndex = 0): GameRng => ({
  next: () => 0.5,
  int: (max) => pickIndex % max,
  shuffle: (items) => items.slice(),
  pick: (items) => items[pickIndex % items.length] ?? items[0],
});

const context = (
  now: number,
  options?: { currentPlayers?: GamePlayer[]; pickIndex?: number; reconnectingPlayers?: GamePlayer[] },
): GameContext => ({
  players,
  activePlayers: options?.currentPlayers ?? players,
  reconnectingPlayers: options?.reconnectingPlayers ?? [],
  rng: rng(options?.pickIndex),
  config: { gridSize: "6", rounds: 1, timeLimitMinutes: 3 },
  content: null,
  now,
  isAdmin: (playerId) => playerId === "host",
});

const completeRound = (
  state: ReturnType<typeof zipModule.setup>,
  now: number,
  getContext: (currentNow: number) => GameContext = context,
) => {
  let completed = state;
  for (const [index, playerId] of ["host", "alice", "bob"].entries()) {
    completed = zipModule.onMove(
      completed,
      { playerId, type: "move", payload: { cells: completed.solutionPath } },
      getContext(now + index),
    );
  }
  return completed;
};

describe("zip game module", () => {
  it("starts in lobby phase", () => {
    const state = zipModule.setup(context(0));
    expect(state.phase).toBe("lobby");
    expect(zipModule.getPhase(state)).toBe("lobby");
  });

  it("rejects start from non-admin", () => {
    const state = zipModule.setup(context(0));
    expect(() =>
      zipModule.onMove(
        state,
        { playerId: "alice", type: "start", payload: undefined },
        context(1000),
      ),
    ).toThrow("Only the host can start");
  });

  it("transitions to playing on start", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    expect(playing.phase).toBe("playing");
    expect(playing.gridSize).toBe(6);
    expect(Object.keys(playing.anchors).length).toBeGreaterThanOrEqual(2);
    expect(playing.solutionPath.length).toBeGreaterThan(0);
    expect(playing.currentRound).toBe(1);
    expect(playing.roundStartedAt).toBe(1000);
    expect(playing.roundEndsAt).toBe(181_000);
  });

  it("creates player boards for all active players", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    expect(Object.keys(playing.players)).toEqual(["host", "alice", "bob"]);
    for (const board of Object.values(playing.players)) {
      expect(board.path.length).toBe(1);
      expect(board.outcome).toBeNull();
      expect(board.hintsUsed).toBe(0);
    }
  });

  it("accepts valid move with full path update", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const solution = playing.solutionPath;

    const cells = [solution[0], solution[1]];
    const afterMove = zipModule.onMove(
      playing,
      { playerId: "alice", type: "move", payload: { cells } },
      context(2000),
    );
    expect(afterMove.players["alice"].path.length).toBe(2);
  });

  it("rejects move when path doesn't start at anchor 1", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const solution = playing.solutionPath;
    expect(() =>
      zipModule.onMove(
        playing,
        {
          playerId: "alice",
          type: "move",
          payload: { cells: [solution[1]] },
        },
        context(2000),
      ),
    ).toThrow("anchor 1");
  });

  it("rejects non-numeric cell payloads", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );

    expect(() =>
      zipModule.onMove(
        playing,
        {
          playerId: "alice",
          type: "move",
          payload: { cells: [{ row: 0, col: 0 }] },
        },
        context(2000),
      ),
    ).toThrow("valid cell IDs");
  });

  it("detects a win when the solution path is submitted", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const solution = playing.solutionPath;

    const afterWin = zipModule.onMove(
      playing,
      { playerId: "alice", type: "move", payload: { cells: solution } },
      context(2000),
    );
    expect(afterWin.players["alice"].outcome).toBe("win");
    expect(afterWin.players["alice"].solvedAt).toBe(2000);
  });

  it("resets a player's path to anchor 1", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const solution = playing.solutionPath;
    const partial = zipModule.onMove(
      playing,
      { playerId: "alice", type: "move", payload: { cells: [solution[0], solution[1]] } },
      context(2000),
    );
    const reset = zipModule.onMove(
      partial,
      { playerId: "alice", type: "reset", payload: undefined },
      context(3000),
    );
    expect(reset.players["alice"].path.length).toBe(1);
    expect(reset.players["alice"].path[0]).toEqual(solution[0]);
  });

  it("increments hintsUsed on hint move", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const afterHint = zipModule.onMove(
      playing,
      { playerId: "alice", type: "hint", payload: undefined },
      context(2000),
    );
    expect(afterHint.players["alice"].hintsUsed).toBe(1);
    expect(afterHint.players["alice"].path.length).toBeGreaterThan(1);
    expect(afterHint.players["alice"].hintAvailableAt).toBe(5000);
  });

  it("enforces a three-second cooldown between hints", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const firstHint = zipModule.onMove(
      playing,
      { playerId: "alice", type: "hint", payload: undefined },
      context(2000),
    );

    expect(() =>
      zipModule.onMove(
        firstHint,
        { playerId: "alice", type: "hint", payload: undefined },
        context(4999),
      ),
    ).toThrow("Hint available in 1s");

    const secondHint = zipModule.onMove(
      firstHint,
      { playerId: "alice", type: "hint", payload: undefined },
      context(5000),
    );
    expect(secondHint.players["alice"].hintsUsed).toBe(2);
  });

  it("moves straight to results when a hint completes the final player path", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const solution = playing.solutionPath;
    const withAliceFinished = zipModule.onMove(
      playing,
      { playerId: "alice", type: "move", payload: { cells: solution } },
      context(2000),
    );
    const withBobFinished = zipModule.onMove(
      withAliceFinished,
      { playerId: "bob", type: "move", payload: { cells: solution } },
      context(3000),
    );
    const almostDone = {
      ...withBobFinished,
      players: {
        ...withBobFinished.players,
        host: {
          ...withBobFinished.players.host,
          path: solution.slice(0, -1),
        },
      },
    };

    const completed = zipModule.onMove(
      almostDone,
      { playerId: "host", type: "hint", payload: undefined },
      context(4000),
    );

    expect(completed.players.host.outcome).toBe("win");
    expect(completed.phase).toBe("results");
  });

  it("times out unfinished players when the round deadline passes", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );

    const timedOut = zipModule.onTick!(playing, context(playing.roundEndsAt));
    expect(timedOut.phase).toBe("results");
    for (const board of Object.values(timedOut.players)) {
      expect(board.outcome).toBe("timeout");
    }
  });

  it("rejects a move that arrives after the round deadline", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );

    expect(() =>
      zipModule.onMove(
        playing,
        {
          playerId: "alice",
          type: "move",
          payload: { cells: playing.solutionPath },
        },
        context(playing.roundEndsAt),
      ),
    ).toThrow("Round time is up");
  });

  it("finishes when all remaining active players have completed after a disconnect", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const withHostFinished = zipModule.onMove(
      playing,
      { playerId: "host", type: "move", payload: { cells: playing.solutionPath } },
      context(2000),
    );
    const withRemainingPlayersFinished = zipModule.onMove(
      withHostFinished,
      { playerId: "alice", type: "move", payload: { cells: playing.solutionPath } },
      context(3000),
    );

    const completed = zipModule.onTick!(
      withRemainingPlayersFinished,
      context(4000, { currentPlayers: players.slice(0, 2) }),
    );

    expect(completed.players.bob.outcome).toBeNull();
    expect(completed.phase).toBe("results");
  });

  it("finishes when every connected player has completed while another is in reconnect grace", () => {
    const inGrace = { reconnectingPlayers: players.filter((player) => player.id === "bob") };
    const playing = zipModule.onMove(
      zipModule.setup(context(0)),
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    const withHostFinished = zipModule.onMove(
      playing,
      { playerId: "host", type: "move", payload: { cells: playing.solutionPath } },
      context(2000, inGrace),
    );
    expect(withHostFinished.phase).toBe("playing");

    const completed = zipModule.onMove(
      withHostFinished,
      { playerId: "alice", type: "move", payload: { cells: playing.solutionPath } },
      context(3000, inGrace),
    );

    expect(completed.players.bob.outcome).toBeNull();
    expect(completed.phase).toBe("results");
  });

  it("supports nextRound for multi-round games", () => {
    const ctx = (now: number): GameContext => ({
      players,
      activePlayers: players,
      reconnectingPlayers: [],
      rng: rng(),
      config: { gridSize: "6", rounds: 3 },
      content: null,
      now,
      isAdmin: (playerId) => playerId === "host",
    });

    const state = zipModule.setup(ctx(0));
    const r1 = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      ctx(1000),
    );
    expect(r1.currentRound).toBe(1);
    expect(r1.totalRounds).toBe(3);

    const r1Done = completeRound(r1, 2000, ctx);
    expect(r1Done.phase).toBe("results");

    const r2 = zipModule.onMove(
      r1Done,
      { playerId: "host", type: "nextRound", payload: undefined },
      ctx(5000),
    );
    expect(r2.phase).toBe("playing");
    expect(r2.currentRound).toBe(2);
  });

  it("rejects nextRound when all rounds are complete", () => {
    const ctx = (now: number): GameContext => ({
      players,
      activePlayers: players,
      reconnectingPlayers: [],
      rng: rng(),
      config: { gridSize: "6", rounds: 1 },
      content: null,
      now,
      isAdmin: (playerId) => playerId === "host",
    });

    const state = zipModule.setup(ctx(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      ctx(1000),
    );
    const done = completeRound(playing, 2000, ctx);

    expect(() =>
      zipModule.onMove(
        done,
        { playerId: "host", type: "nextRound", payload: undefined },
        ctx(5000),
      ),
    ).toThrow("All rounds are complete");
  });

  it("isFinished returns true only when final round results are reached", () => {
    const state = zipModule.setup(context(0));
    expect(zipModule.isFinished!(state)).toBe(false);

    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );
    expect(zipModule.isFinished!(playing)).toBe(false);

    const done = completeRound(playing, 2000);
    expect(done.phase).toBe("results");
    expect(zipModule.isFinished!(done)).toBe(true);
  });

  it("publicView exposes the client puzzle contract without the solution during play", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );

    const pub = zipModule.publicView(playing, context(2000)) as {
      phase: string;
      anchors: Record<string, number>;
      barriers: Array<{ from: number; to: number }>;
      deadCells: number[];
      roundStartedAt: number;
      roundEndsAt: number;
      standings: Array<{ playerId: string; cellsFilled: number }>;
      result: unknown;
    };
    expect(pub.phase).toBe("playing");
    expect(Object.values(pub.anchors)).toContain(1);
    expect(Array.isArray(pub.barriers)).toBe(true);
    expect(Array.isArray(pub.deadCells)).toBe(true);
    expect(pub.roundStartedAt).toBe(1000);
    expect(pub.roundEndsAt).toBe(181_000);
    expect(pub.standings.length).toBe(3);
    expect(pub.result).toBeNull();
  });

  it("playerView reveals only the player's own path", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1000),
    );

    const view = zipModule.playerView(playing, "alice", context(2000)) as {
      path: Array<number>;
      outcome: string | null;
      hintsUsed: number;
      hintAvailableAt: number;
    };
    expect(view.path.length).toBe(1);
    expect(view.outcome).toBeNull();
    expect(view.hintsUsed).toBe(0);
    expect(view.hintAvailableAt).toBe(0);
  });

  it("publishes the solve times, result and round fields the native board reads", () => {
    const state = zipModule.setup(context(0));
    const playing = zipModule.onMove(state, { playerId: "host", type: "start", payload: undefined }, context(1000));
    const solution = playing.solutionPath;
    const undone = zipModule.onMove(
      zipModule.onMove(playing, { playerId: "alice", type: "move", payload: { cells: [solution[0], solution[1]] } }, context(1500)),
      { playerId: "alice", type: "move", payload: { cells: [solution[0]] } },
      context(1600),
    );
    expect(undone.players["alice"]?.path).toEqual([solution[0]]);
    const solved = zipModule.onMove(playing, { playerId: "alice", type: "move", payload: { cells: solution } }, context(4000));
    const pub = zipModule.publicView(solved, context(5000)) as {
      gridSize: number;
      serverNow: number;
      currentRound: number;
      totalRounds: number;
      isFinalRound: boolean;
      standings: Array<{ playerId: string; outcome: string | null; solvedAt: number | null; totalCells: number }>;
    };
    expect(pub.gridSize).toBe(6);
    expect(pub.serverNow).toBe(5000);
    expect(pub.currentRound).toBe(1);
    expect(pub.isFinalRound).toBe(true);
    const alice = pub.standings.find((row) => row.playerId === "alice");
    expect(alice?.outcome).toBe("win");
    expect(alice?.solvedAt).toBe(4000);
    expect(pub.standings[0]?.playerId).toBe("alice");
    const mine = zipModule.playerView(solved, "alice", context(5000)) as { solvedAt: number | null; outcome: string | null };
    expect(mine.solvedAt).toBe(4000);
    expect(mine.outcome).toBe("win");
  });
});
