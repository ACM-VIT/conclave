import { describe, expect, it, vi } from "vitest";
import { CHESS_BOT_ID, chessModule } from "../server/games/modules/chess.js";
import { pickBotMove, pickQuickMove, searchMove } from "../server/games/chessBot.js";
import { GameSession } from "../server/games/engine.js";
import { GameMoveError } from "../server/games/types.js";
import type { GameConfig, GameContext, GamePlayer, GameRng } from "../server/games/types.js";
import { Chess } from "chess.js";

const players: GamePlayer[] = [
  { id: "host", name: "Host" },
  { id: "p2", name: "Pat" },
];

const rng = (next = 0.99): GameRng => ({
  next: () => next,
  int: () => 0,
  shuffle: (items) => items.slice(),
  pick: (items) => items[0],
});

const context = (
  now: number,
  options?: {
    config?: GameConfig;
    activePlayers?: GamePlayer[];
    players?: GamePlayer[];
    rng?: GameRng;
  },
): GameContext => ({
  players: options?.players ?? players,
  activePlayers: options?.activePlayers ?? options?.players ?? players,
  reconnectingPlayers: [],
  rng: options?.rng ?? rng(),
  config: options?.config ?? {},
  content: null,
  now,
  isAdmin: (playerId) => playerId === "host",
});

type ChessState = ReturnType<typeof chessModule.setup>;

const started = (config: GameConfig = {}, opts?: { players?: GamePlayer[] }) => {
  const ctxOpts = { config, players: opts?.players };
  const state = chessModule.setup(context(0, ctxOpts));
  return chessModule.onMove(
    state,
    { playerId: "host", type: "start", payload: undefined },
    context(1_000, ctxOpts),
  );
};

const play = (
  state: ChessState,
  playerId: string,
  from: string,
  to: string,
  now: number,
  config: GameConfig = {},
) =>
  chessModule.onMove(
    state,
    { playerId, type: "move", payload: { from, to } },
    context(now, { config }),
  );

type PublicView = {
  phase: string;
  mode: string;
  clocks: Record<"white" | "black", number | null>;
  timeControlMs: number | null;
  incrementMs: number;
  moveTimeMs: number | null;
  allowTakebacks: boolean;
  bot: { side: string; level: string; name: string } | null;
  turnSide: "white" | "black";
  fen: string;
  moves: { san: string; auto: boolean; byPlayerId: string }[];
  teams: Record<"white" | "black", { id: string; name: string; captain: boolean }[]>;
  takebackRequest: { side: string; byName: string } | null;
  result: { winner: string; reason: string } | null;
};

const view = (state: ChessState, now: number): PublicView =>
  chessModule.publicView(state, context(now)) as PublicView;

describe("chess config", () => {
  it("parses time control presets with increments", () => {
    const state = chessModule.setup(context(0, { config: { timeControl: "180+2" } }));
    const pub = view(state, 0);
    expect(pub.timeControlMs).toBe(180_000);
    expect(pub.incrementMs).toBe(2_000);
    expect(pub.clocks).toEqual({ white: 180_000, black: 180_000 });
  });

  it("supports unlimited time and rapid fire per-move caps", () => {
    const state = chessModule.setup(
      context(0, { config: { timeControl: "unlimited", rapidFire: "10" } }),
    );
    const pub = view(state, 0);
    expect(pub.timeControlMs).toBeNull();
    expect(pub.moveTimeMs).toBe(10_000);
  });

  it("defaults to a 10 minute game with takebacks allowed", () => {
    const state = chessModule.setup(context(0));
    const pub = view(state, 0);
    expect(pub.timeControlMs).toBe(600_000);
    expect(pub.incrementMs).toBe(0);
    expect(pub.moveTimeMs).toBeNull();
    expect(pub.allowTakebacks).toBe(true);
  });
});

describe("chess clocks", () => {
  it("charges thinking time to the side to move and adds the increment", () => {
    let state = started({ timeControl: "120+1" });
    state = play(state, "host", "e2", "e4", 6_000);
    const pub = view(state, 6_000);
    expect(pub.clocks.white).toBe(116_000);
    expect(pub.clocks.black).toBe(120_000);
    expect(pub.turnSide).toBe("black");
  });

  it("flags the side to move on timeout", () => {
    let state = started({ timeControl: "60+0" });
    state = chessModule.onTick!(state, context(62_000));
    const pub = view(state, 62_000);
    expect(pub.phase).toBe("results");
    expect(pub.result).toEqual({ winner: "black", reason: "timeout" });
  });

  it("scores a timeout against a lone king as a draw", () => {
    let state = started({ timeControl: "60+0" }) as {
      [key: string]: unknown;
      clocks: Record<string, number | null>;
    };
    state = {
      ...state,
      fen: "k7/8/8/8/8/8/8/K7 b - - 0 1",
      turn: "b",
      turnStartedAt: 1_000,
      clocks: { white: 60_000, black: 100 },
    };
    const next = chessModule.onTick!(state as ChessState, context(5_000));
    const pub = view(next, 5_000);
    expect(pub.result).toEqual({ winner: "draw", reason: "timeout" });
  });
});

describe("chess rapid fire", () => {
  it("auto-plays a random legal move when the per-move timer expires", () => {
    let state = started({ timeControl: "unlimited", rapidFire: "10" });
    expect(chessModule.onTick!(state, context(10_500))).toBe(state);
    state = chessModule.onTick!(state, context(11_200));
    const pub = view(state, 11_200);
    expect(pub.moves).toHaveLength(1);
    expect(pub.moves[0].auto).toBe(true);
    expect(pub.moves[0].byPlayerId).toBe("host");
    expect(pub.turnSide).toBe("black");
  });
});

describe("chess takebacks", () => {
  it("rewinds one ply when the mover asks before the reply", () => {
    let state = started();
    const startFen = view(state, 1_000).fen;
    state = play(state, "host", "e2", "e4", 2_000);
    state = chessModule.onMove(
      state,
      { playerId: "host", type: "requestTakeback", payload: undefined },
      context(3_000),
    );
    expect(view(state, 3_000).takebackRequest?.side).toBe("white");
    state = chessModule.onMove(
      state,
      { playerId: "p2", type: "acceptTakeback", payload: undefined },
      context(4_000),
    );
    const pub = view(state, 4_000);
    expect(pub.moves).toHaveLength(0);
    expect(pub.fen).toBe(startFen);
    expect(pub.turnSide).toBe("white");
  });

  it("rewinds two plies when the opponent already replied", () => {
    let state = started();
    state = play(state, "host", "e2", "e4", 2_000);
    state = play(state, "p2", "e7", "e5", 3_000);
    state = chessModule.onMove(
      state,
      { playerId: "host", type: "requestTakeback", payload: undefined },
      context(4_000),
    );
    state = chessModule.onMove(
      state,
      { playerId: "p2", type: "acceptTakeback", payload: undefined },
      context(5_000),
    );
    const pub = view(state, 5_000);
    expect(pub.moves).toHaveLength(0);
    expect(pub.turnSide).toBe("white");
  });

  it("rejects takebacks when disabled", () => {
    let state = started({ takebacks: "off" });
    state = play(state, "host", "e2", "e4", 2_000);
    expect(() =>
      chessModule.onMove(
        state,
        { playerId: "host", type: "requestTakeback", payload: undefined },
        context(3_000),
      ),
    ).toThrow(GameMoveError);
  });
});

describe("chess vs computer", () => {
  const soloConfig: GameConfig = {
    mode: "computer",
    side: "white",
    difficulty: "easy",
    timeControl: "unlimited",
  };
  const solo = () => started(soloConfig, { players: [players[0]] });

  it("seats the starter against the bot on the chosen side", () => {
    const state = solo();
    const pub = view(state, 1_000);
    expect(pub.mode).toBe("computer");
    expect(pub.bot?.side).toBe("black");
    expect(pub.teams.white).toEqual([{ id: "host", name: "Host", captain: true }]);
    expect(pub.teams.black).toEqual([{ id: CHESS_BOT_ID, name: "Computer", captain: true }]);
  });

  it("answers with a legal move after its thinking delay", () => {
    let state = solo();
    state = play(state, "host", "e2", "e4", 2_000, soloConfig);
    state = chessModule.onTick!(state, context(10_000, { config: soloConfig }));
    const pub = view(state, 10_000);
    expect(pub.moves).toHaveLength(2);
    expect(pub.moves[1].byPlayerId).toBe(CHESS_BOT_ID);
    expect(pub.turnSide).toBe("white");
    expect(new Chess(pub.fen).isGameOver()).toBe(false);
  });

  it("waits for the search instead of thinking on the tick, then plays its answer", () => {
    const waiting = play(solo(), "host", "e2", "e4", 2_000, soloConfig);
    const tick = (now: number, background?: { value: unknown }) =>
      chessModule.onTick!(waiting, context(now, { config: soloConfig }), background);
    expect(tick(3_500)).toBe(waiting);
    const answered = view(tick(3_500, { value: { from: "a7", to: "a6" } }), 3_500);
    expect(answered.moves.map((move) => move.san)).toEqual(["e4", "a6"]);
  });

  it("still moves when the search fails, and before its own clock runs out when no answer comes", () => {
    const config: GameConfig = { ...soloConfig, timeControl: "60+0" };
    const waiting = play(started(config, { players: [players[0]] }), "host", "e2", "e4", 2_000, config);
    const tick = (state: ChessState, now: number, background?: { value: unknown }) =>
      view(chessModule.onTick!(state, context(now, { config }), background), now);
    expect(tick(waiting, 3_500, { value: null }).moves).toHaveLength(2);
    expect(tick(waiting, 5_000).moves).toHaveLength(1);
    expect(tick(waiting, 5_500).moves).toHaveLength(2);

  });

  it.each([
    { left: 600, tickAt: 100 },
    { left: 700, tickAt: 250 },
    { left: 1_000, tickAt: 400 },
    { left: 1_500, tickAt: 450 },
  ])("moves on the last tick before its clock runs out, with $left ms left", ({ left, tickAt }) => {
    const config: GameConfig = { ...soloConfig, timeControl: "60+0" };
    let state = play(
      { ...started(config, { players: [players[0]] }), clocks: { white: 60_000, black: left } },
      "host", "e2", "e4", 2_000, config,
    );
    for (let now = 2_000 + tickAt; now < 4_000; now += chessModule.tickMs!) {
      state = chessModule.onTick!(state, context(now, { config }));
    }
    expect(view(state, 4_000).moves).toHaveLength(2);
    expect(view(state, 4_000).result).toBeNull();
  });

  it("drops the bot's answer to a position that was taken back", async () => {
    const session = new GameSession({
      module: chessModule, players: [players[0]], adminIds: ["host"], hostId: "host", config: soloConfig, seed: 3,
    });
    const pub = () => session.getPublicState().view as PublicView;
    const move = (type: string, payload?: unknown) =>
      expect(session.applyMove("host", type, payload)).toEqual({ ok: true });
    move("start");
    move("move", { from: "e2", to: "e4" });
    move("requestTakeback");
    move("move", { from: "d2", to: "d4" });
    await vi.waitFor(() => {
      session.tick(Date.now());
      expect(pub().moves).toHaveLength(2);
    }, { timeout: 10_000 });
    expect(pub().moves[0].san).toBe("d4");
    expect(pub().turnSide).toBe("white");
  });

  it("applies takebacks against the computer instantly", () => {
    let state = solo();
    state = play(state, "host", "e2", "e4", 2_000, soloConfig);
    state = chessModule.onTick!(state, context(10_000, { config: soloConfig }));
    state = chessModule.onMove(
      state,
      { playerId: "host", type: "requestTakeback", payload: undefined },
      context(11_000, { config: soloConfig }),
    );
    const pub = view(state, 11_000);
    expect(pub.moves).toHaveLength(0);
    expect(pub.turnSide).toBe("white");
    expect(pub.takebackRequest).toBeNull();
  });

  it("refuses draw offers", () => {
    let state = solo();
    state = play(state, "host", "e2", "e4", 2_000, soloConfig);
    expect(() =>
      chessModule.onMove(
        state,
        { playerId: "host", type: "offerDraw", payload: undefined },
        context(3_000, { config: soloConfig }),
      ),
    ).toThrow(/play on/);
  });

  it("requires at least one player, not two", () => {
    const state = chessModule.setup(
      context(0, { config: soloConfig, players: [players[0]] }),
    );
    const startedState = chessModule.onMove(
      state,
      { playerId: "host", type: "start", payload: undefined },
      context(1_000, { config: soloConfig, players: [players[0]] }),
    );
    expect(chessModule.getPhase(startedState)).toBe("playing");
  });
});

describe("chess bot engine", () => {
  const positions = [
    new Chess().fen(),
    "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
    "8/2k5/8/8/3q4/8/2K5/8 b - - 0 1",
  ];
  it.each(positions.flatMap((fen) =>
    (["easy", "medium", "hard"] as const).map((level) => ({ fen, level })),
  ))("returns a legal $level move for $fen", ({ fen, level }) => {
    const move = pickBotMove(fen, level, rng(0.5));
    expect(move).not.toBeNull();
    const game = new Chess(fen);
    expect(() => game.move({ from: move!.from, to: move!.to, promotion: move!.promotion ?? "q" })).not.toThrow();
  });

  it("finds mate in one on hard", () => {
    const move = pickBotMove("7k/1R6/8/8/8/8/8/R3K3 w - - 0 1", "hard", rng(0.99));
    expect(move).toEqual({ from: "a1", to: "a8", promotion: undefined });
  });

  it.each([40, 200])("leaves the board as it found it when the budget stops it after %i nodes", (maxNodes) => {
    const fen = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 4 4";
    const game = new Chess(fen);
    const move = searchMove(
      game,
      { depth: 4, maxNodes, maxMs: 60_000, noise: 0, randomMoveChance: 0, quiescence: true, deeperEndgames: true },
      rng(),
    );
    expect(game.fen()).toBe(fen);
    expect(game.history()).toEqual([]);
    expect(() => game.move(move)).not.toThrow();
  });

  it("takes a mate or a hanging queen without a search", () => {
    expect(pickQuickMove("7k/1R6/8/8/8/8/8/R3K3 w - - 0 1")).toMatchObject({ from: "a1", to: "a8" });
    expect(pickQuickMove("rnb1kbnr/pppp1ppp/8/8/8/3q4/PPPPPPPP/RNBQKBNR w KQkq - 0 1")).toMatchObject({ to: "d3" });
  });

  it("returns null when the game is over", () => {
    const game = new Chess();
    for (const san of ["f3", "e5", "g4", "Qh4#"]) game.move(san);
    expect(pickBotMove(game.fen(), "medium", rng())).toBeNull();
  });
});
