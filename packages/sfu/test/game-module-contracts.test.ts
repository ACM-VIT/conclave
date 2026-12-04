import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { normalizeConfig } from "../server/games/config.js";
import { getGameCatalog, getGameModule } from "../server/games/registry.js";
import { createRng } from "../server/games/rng.js";
import { GameMoveError, type GameContext, type GameModule, type GamePlayer } from "../server/games/types.js";

const modulesDir = fileURLToPath(new URL("../server/games/modules/", import.meta.url));
const moduleFiles = readdirSync(modulesDir).filter((file) => file.endsWith(".ts"));

const isGameModule = (value: unknown): value is GameModule =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as GameModule).id === "string" &&
  typeof (value as GameModule).setup === "function";

const contextFor = (module: GameModule, seed = 1234): GameContext => {
  const count = Math.max(module.minPlayers, Math.min(module.maxPlayers, 3));
  const players: GamePlayer[] = Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Player ${index + 1}`,
  }));
  return {
    players,
    activePlayers: players,
    reconnectingPlayers: [],
    rng: createRng(seed),
    config: normalizeConfig(module.options, {}),
    content: null,
    now: 1_700_000_000_000,
    isAdmin: (playerId) => playerId === "p1",
  };
};

const snapshot = (module: GameModule, seed: number) => {
  const ctx = contextFor(module, seed);
  const state = module.setup(ctx);
  return JSON.stringify({
    phase: module.getPhase(state),
    publicView: module.publicView(state, ctx),
    playerViews: ctx.players.map((player) => module.playerView(state, player.id, ctx)),
  });
};

describe("every module file is a registered game", () => {
  it.each(moduleFiles)("%s", async (file) => {
    const exports = (await import(pathToFileURL(path.join(modulesDir, file)).href)) as Record<string, unknown>;
    const modules = Object.values(exports).filter(isGameModule);
    expect(modules).toHaveLength(1);
    expect(getGameModule(modules[0].id)).toBe(modules[0]);
  });
});

it("gives every catalog entry its own id", () => {
  const ids = getGameCatalog().map((entry) => entry.id);
  expect(new Set(ids).size).toBe(ids.length);
});

describe.each(getGameCatalog().map((entry) => entry.id))("game %s", (id) => {
  const module = getGameModule(id) as GameModule;

  it("starts without generated content and with default options", () => {
    expect(module.minPlayers).toBeGreaterThanOrEqual(1);
    expect(module.maxPlayers).toBeGreaterThanOrEqual(module.minPlayers);
    expect(() => snapshot(module, 1234)).not.toThrow();
  });

  it("takes all randomness from ctx.rng, hidden state included", () => {
    expect(module.setup(contextFor(module, 1234))).toEqual(module.setup(contextFor(module, 1234)));
    expect(snapshot(module, 1234)).toBe(snapshot(module, 1234));
  });

  it("replays the host's start move from the seed alone", () => {
    const startFrom = (seed: number) => {
      const ctx = contextFor(module, seed);
      const state = module.setup(ctx);
      try {
        return { state: module.onMove(state, { playerId: "p1", type: "start", payload: null }, ctx) };
      } catch (error) {
        return { error: String(error) };
      }
    };
    expect(startFrom(1234)).toEqual(startFrom(1234));
  });

  it.each(["p1", "p2"])("rejects an unknown move from %s (p1 hosts) with GameMoveError", (playerId) => {
    const ctx = contextFor(module);
    const state = module.setup(ctx);
    expect(() => module.onMove(state, { playerId, type: "not-a-move", payload: null }, ctx)).toThrow(GameMoveError);
  });

  it.runIf(Boolean(module.hasLeaderboard))("publishes a scoreboard of { id, name, score } in every phase through results when nobody moves", () => {
    const base = contextFor(module);
    let ctx = base;
    let state = module.setup(ctx);
    const expectScoreboard = () => {
      const phase = module.getPhase(state);
      const view = module.publicView(state, ctx) as { scoreboard?: unknown };
      expect(Array.isArray(view.scoreboard), `scoreboard in ${phase}`).toBe(true);
      for (const row of view.scoreboard as Array<Record<string, unknown>>) {
        expect(typeof row.id, `scoreboard id in ${phase}`).toBe("string");
        expect(typeof row.name, `scoreboard name in ${phase}`).toBe("string");
        expect(typeof row.score, `scoreboard score in ${phase}`).toBe("number");
      }
    };
    expectScoreboard();
    state = module.onMove(state, { playerId: "p1", type: "start", payload: null }, ctx);
    for (let step = 1; step <= 1000 && !module.isFinished?.(state); step += 1) {
      expectScoreboard();
      ctx = { ...base, now: base.now + step * 5_000 };
      state = module.onTick?.(state, ctx) ?? state;
    }
    expect(module.isFinished?.(state), "finishes on its own timers").toBe(true);
    expectScoreboard();
  });

  it.runIf(module.tickMs !== undefined)("publishes serverNow so clients can correct their clocks", () => {
    const ctx = contextFor(module);
    const view = module.publicView(module.setup(ctx), ctx) as { serverNow?: unknown };
    expect(view.serverNow).toBe(ctx.now);
  });
});
