import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRng } from "../server/games/rng.js";
import { GameMoveError, type GameContext, type GameModule, type GamePlayer } from "../server/games/types.js";

type ScaffoldGame = (options: { root: string; id: string; name?: string }) => Record<string, string>;

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const gamesDir = fileURLToPath(new URL("../server/games/", import.meta.url));
const copied = [
  "packages/sfu/server/games/registry.ts",
  "apps/web/src/app/components/games/registry.tsx",
  "apps/web/src/app/components/games/moves.ts",
  "packages/sfu/scripts/gen-source-manifest.mjs",
];

const players: GamePlayer[] = [
  { id: "host", name: "Host" },
  { id: "guest", name: "Guest" },
];

const ctx: GameContext = {
  players,
  activePlayers: players,
  reconnectingPlayers: [],
  rng: createRng(7),
  config: {},
  content: null,
  now: 1_700_000_000_000,
  isAdmin: (playerId) => playerId === "host",
};

let root = "";
let game: GameModule<unknown>;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "new-game-run-"));
  for (const file of copied) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    copyFileSync(path.join(repo, file), path.join(root, file));
  }
  mkdirSync(path.join(root, "packages/sfu/server/games/modules"), { recursive: true });
  mkdirSync(path.join(root, "packages/sfu/server/analytics"), { recursive: true });

  const scaffoldUrl = pathToFileURL(path.join(repo, "packages/sfu/scripts/new-game.mjs")).href;
  const { scaffoldGame } = (await import(scaffoldUrl)) as { scaffoldGame: ScaffoldGame };
  const paths = scaffoldGame({ root, id: "scaffold-run", name: "Scaffold Run" });

  const generated = readFileSync(path.join(root, paths.module), "utf8").replace(
    /from "\.\.\/([\w/]+)\.js"/g,
    (_, file: string) => `from ${JSON.stringify(path.join(gamesDir, `${file}.ts`))}`,
  );
  const runnable = path.join(root, "scaffoldRun.ts");
  writeFileSync(runnable, generated);
  const exports = (await import(pathToFileURL(runnable).href)) as { scaffoldRunModule: GameModule<unknown> };
  game = exports.scaffoldRunModule;
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

const move = (playerId: string, type: string) => ({ playerId, type, payload: null });

describe("a game made by new:game", () => {
  it("runs from lobby to results when the host starts and finishes it", () => {
    let state = game.setup(ctx);
    expect(game.getPhase(state)).toBe("lobby");
    expect(game.isFinished?.(state)).toBe(false);
    expect(game.publicView(state, ctx)).toEqual({ phase: "lobby", totalPlayers: 2 });

    state = game.onMove(state, move("host", "start"), ctx);
    expect(game.getPhase(state)).toBe("active");

    state = game.onMove(state, move("host", "finish"), ctx);
    expect(game.getPhase(state)).toBe("results");
    expect(game.isFinished?.(state)).toBe(true);
  });

  it("rejects guests, moves out of order and unknown moves with GameMoveError", () => {
    const lobby = game.setup(ctx);
    expect(() => game.onMove(lobby, move("guest", "start"), ctx)).toThrow(GameMoveError);
    expect(() => game.onMove(lobby, move("host", "finish"), ctx)).toThrow(GameMoveError);
    expect(() => game.onMove(lobby, move("host", "not-a-move"), ctx)).toThrow(GameMoveError);

    const active = game.onMove(lobby, move("host", "start"), ctx);
    expect(() => game.onMove(active, move("host", "start"), ctx)).toThrow(GameMoveError);
  });
});
