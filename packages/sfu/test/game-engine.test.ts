import { describe, expect, it, vi } from "vitest";
import type { Router } from "mediasoup/types";
import { Room } from "../config/classes/Room.js";
import { GameSession } from "../server/games/engine.js";
import type { GameContext, GameModule, GamePlayer } from "../server/games/types.js";

type State = { phase: "lobby" };

const players: GamePlayer[] = [{ id: "host", name: "Host" }];

const moduleWithTextConfig: GameModule<State> = {
  id: "config-test",
  name: "Config Test",
  description: "Exercises public config redaction",
  minPlayers: 1,
  maxPlayers: 4,
  options: [
    { id: "topic", type: "text", label: "Topic", default: "", maxLength: 120 },
    { id: "rounds", type: "number", label: "Rounds", min: 1, max: 10, default: 3 },
    {
      id: "pace",
      type: "select",
      label: "Pace",
      default: "normal",
      choices: [
        { value: "normal", label: "Normal" },
        { value: "fast", label: "Fast" },
      ],
    },
  ],
  setup: (_ctx: GameContext) => ({ phase: "lobby" }),
  onMove: (state: State) => state,
  getPhase: (state: State) => state.phase,
  publicView: () => ({}),
  playerView: () => ({}),
};

describe("GameSession public state", () => {
  it("omits free-text config from the public rematch config", () => {
    const session = new GameSession({
      module: moduleWithTextConfig,
      players,
      adminIds: ["host"],
      hostId: "host",
      config: {
        topic: "private team lore",
        rounds: 5,
        pace: "fast",
      },
    });

    expect(session.getPublicState(0).config).toEqual({
      rounds: 5,
      pace: "fast",
    });
  });
});

type Work = { signal: AbortSignal; settle: (value: unknown) => void; fail: (error: Error) => void };
type BackgroundState = { phase: "playing" | "results"; question: string | null; answer: unknown };

const backgroundSession = () => {
  const work = new Map<string, Work>();
  const module: GameModule<BackgroundState> = {
    id: "background-test",
    name: "Background Test",
    description: "Exercises background work",
    minPlayers: 1,
    maxPlayers: 4,
    setup: () => ({ phase: "playing", question: "first", answer: "none" }),
    onMove: (state, move) =>
      move.type === "finish" ? { ...state, phase: "results" } : { ...state, question: move.payload as string | null },
    background: ({ question }) =>
      question === null
        ? null
        : { key: question, run: (signal) => new Promise((settle, fail) => work.set(question, { signal, settle, fail })) },
    onTick: (state, _ctx, background) => (background ? { ...state, question: null, answer: background.value } : state),
    getPhase: (state) => state.phase,
    publicView: (state) => state.answer,
    playerView: () => ({}),
    isFinished: (state) => state.phase === "results",
  };
  const session = new GameSession({ module, players, adminIds: ["host"], hostId: "host" });
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  return { session, work, settled, answer: () => session.getPublicState().view };
};

describe("ADR 0060: background work", () => {
  it("hands a result to the next tick and leaves the state alone until then", async () => {
    const { session, work, settled, answer } = backgroundSession();
    expect(session.tick()).toBe(false);
    work.get("first")!.settle("done");
    await settled();
    expect(answer()).toBe("none");
    expect(session.tick()).toBe(true);
    expect(answer()).toBe("done");
    expect(session.tick()).toBe(false);
  });

  it("drops the result of work the state no longer asks for", async () => {
    const { session, work, settled, answer } = backgroundSession();
    session.applyMove("host", "ask", "second");
    expect(work.get("first")!.signal.aborted).toBe(true);
    work.get("first")!.settle("stale");
    await settled();
    expect(session.tick()).toBe(false);
    work.get("second")!.settle("fresh");
    await settled();
    session.tick();
    expect(answer()).toBe("fresh");
  });

  it("reports failed work as null so the game can carry on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { session, work, settled, answer } = backgroundSession();
    work.get("first")!.fail(new Error("boom"));
    await settled();
    expect(session.tick()).toBe(true);
    expect(answer()).toBeNull();
  });

  it.each([
    ["the game finishes", (session: GameSession) => session.applyMove("host", "finish", null)],
    ["the room closes", (session: GameSession) => {
      const room = new Room({ id: "room", clientId: "conclave", workerPid: null, router: { close: () => {} } as unknown as Router });
      room.gameSession = session;
      room.close();
    }],
  ])("withdraws the work when %s", (_when, end) => {
    const { session, work } = backgroundSession();
    expect(work.get("first")!.signal.aborted).toBe(false);
    end(session);
    expect(work.get("first")!.signal.aborted).toBe(true);
  });
});
