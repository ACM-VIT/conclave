import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { runDecisionBatches } from "@conclave/ai/decisions";
import { Admin } from "../config/classes/Admin.js";
import { Client } from "../config/classes/Client.js";
import type { AddressInfo } from "node:net";
import type { Server as SocketIOServer } from "socket.io";
import type { Room } from "../config/classes/Room.js";
import { config } from "../config/config.js";
import { createSfuApp } from "../server/http/createApp.js";
import { createSfuState } from "../server/state.js";
import { RoomAiCredentials } from "../server/roomAiCredentials.js";
import type { GameSession } from "../server/games/engine.js";
import { LONG_SHOT_BANK } from "../server/games/longShotBank.js";
import type { GameMoveResponse, GamePublicState, GameStartResponse } from "../server/games/types.js";
import type { ConnectionContext } from "../server/socket/context.js";
import { registerGameHandlers } from "../server/socket/handlers/gameHandlers.js";
import { registerRoomAiHandlers } from "../server/socket/handlers/roomAiHandlers.js";

type DecisionCall = Parameters<typeof runDecisionBatches>[0];
const { captureGameEvent, decide, writeQuestions } = vi.hoisted(() => ({
  captureGameEvent: vi.fn(),
  decide: vi.fn<(call: DecisionCall) => Promise<object>>(),
  writeQuestions: vi.fn(),
}));
vi.mock("@conclave/ai/decisions", async (original) => ({
  ...(await original<typeof import("@conclave/ai/decisions")>()),
  runDecisionBatches: decide,
}));
vi.mock("@conclave/ai/server", async (original) => ({
  ...(await original<typeof import("@conclave/ai/server")>()),
  generateAiText: writeQuestions,
}));
vi.mock("../server/analytics/posthog.js", async (original) => ({
  ...(await original<typeof import("../server/analytics/posthog.js")>()),
  captureGameEvent,
}));
vi.mock("../server/socket/rateLimit.js", () => ({
  takeToken: () => true,
  RATE_LIMITS: { gameControl: {}, gameMove: {}, chatImageUpload: {} },
}));

type Handler = (...args: unknown[]) => Promise<void> | void;
type LongShotView = { prompt: string; turnPlayerId: string; lastMiss: { text: string; reason: string } | null };
type LongShotPlayer = { answer: { text: string } | null; lastMiss: { reason: string } | null };

const T0 = 1_800_000_000_000;
const offList = "Zzyzx berry";
const judged = {
  correct: { type: "noul", noul: 0.95 },
  unsafe: { type: "noul", noul: 0.02 },
  rarity: { type: "score", score: 3, probabilities: { "3": 0.9, "0": 0.1 }, confidence: 0.8 },
  repeat: { type: "choice", choice: "new", probabilities: { new: 0.95 }, confidence: 0.9 },
};

const madeFromTopic = JSON.stringify({
  prompts: LONG_SHOT_BANK.slice(0, 3).map((question, index) => ({
    ...question,
    category: "Atlantis team",
    prompt: `Atlantis question ${index}`,
  })),
});

const meeting = () => {
  const socket = (id: string) => ({ id: `${id}-socket`, connected: true, on: vi.fn(), emit: vi.fn() });
  const member = (prototype: object, id: string) =>
    Object.defineProperties(Object.create(prototype), {
      id: { value: id },
      isObserver: { value: false },
      socket: { value: socket(id) },
    }) as Client;
  const people = {
    host: member(Admin.prototype, "host"),
    ana: member(Client.prototype, "ana"),
  };
  const roomEmit = vi.fn();
  const io = { to: () => ({ emit: roomEmit }) } as unknown as SocketIOServer;
  const clients = new Map(Object.entries(people));
  const room = {
    id: "room",
    clientId: "client",
    channelId: "room",
    clients,
    userKeysById: new Map(),
    getClient: (id: string) => clients.get(id),
    getDisplayNameForUser: (id: string) => id,
    hasPendingDisconnect: () => false,
    aiCredentials: new RoomAiCredentials(),
    gameGeneration: null,
    gameSession: null as GameSession | null,
    gameTickTimer: null as NodeJS.Timeout | null,
    gameVote: null,
  };
  const call = async <Answer>(id: keyof typeof people, event: string, data: object) => {
    const on = vi.fn();
    const context = {
      socket: Object.assign(people[id].socket, { on }),
      io,
      currentRoom: room,
      currentClient: people[id],
    } as unknown as ConnectionContext;
    registerGameHandlers(context);
    registerRoomAiHandlers(context);
    const handlers = Object.fromEntries(on.mock.calls) as Record<string, Handler>;
    const answer = vi.fn<(response: Answer) => void>();
    await handlers[event](data, answer);
    return answer.mock.calls[0][0];
  };
  const start = (data: object) => call<GameStartResponse>("host", "game:start", data);
  const answer = (id: keyof typeof people, text: string, agreedCompanies?: string[]) =>
    call<GameMoveResponse>(id, "game:move", {
      gameId: "long-shot",
      type: "answer",
      payload: { text },
      agreedCompanies,
    });
  const longShot = async (options: object = {}, agreedCompanies?: string[]) => {
    expect(await start({ gameId: "long-shot", options, agreedCompanies })).toMatchObject({
      success: true,
    });
    await call("host", "game:move", { gameId: "long-shot", type: "start" });
    vi.advanceTimersByTime(3_500);
  };
  const lastState = () =>
    roomEmit.mock.calls.filter(([event]) => event === "game:state").at(-1)?.[1] as GamePublicState;
  const configure = (settings: object) =>
    call("host", "ai:configure", { roomId: "room", feature: "answers", settings });
  const configureByAssistant = async (settings: object) => {
    const state = createSfuState();
    state.rooms.set("room", room as unknown as Room);
    const app = createSfuApp({ state, config: { ...config, sfuSecret: "secret" }, getIo: () => io });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/internal/ai/settings`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-room-ai-secret": "secret" },
      body: JSON.stringify({
        roomId: "room",
        clientId: "client",
        channelId: "room",
        userId: "host",
        feature: "answers",
        settings,
      }),
    });
    server.close();
    return response.status;
  };
  const seenBy = (id: keyof typeof people) => room.gameSession!.getPlayerView(id) as LongShotPlayer;
  return { room, start, answer, longShot, lastState, configure, configureByAssistant, seenBy };
};

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("OPENAI_API_KEY", "sk-fixture");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("TYPESAFE_API_KEY", "");
  vi.stubEnv("CLOUDFLARE_AI_API_KEY", "abc123def456:token");
  captureGameEvent.mockReset();
  decide.mockReset().mockResolvedValue(judged);
  writeQuestions.mockReset().mockRejectedValue(new Error("fixture"));
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("a topic for AI made questions", () => {
  it.each([
    ["trivia", ["openai"]],
    ["long-shot", ["openai", "cloudflare"]],
  ])("goes to no company in %s until the host agreed to each one", async (gameId, companies) => {
    const { room, start } = meeting();
    const options = { topic: "space" };
    const refusal = { success: false, code: "ai_consent_required", companies };
    expect(await start({ gameId, options })).toEqual(refusal);
    expect(await start({ gameId, options, agreedCompanies: ["anthropic"] })).toEqual(refusal);
    expect(writeQuestions).not.toHaveBeenCalled();
    expect(room.gameGeneration).toBeNull();

    await start({ gameId, options, agreedCompanies: companies });
    expect(writeQuestions).toHaveBeenCalled();
  });

  it.each([
    ["the judge changes", { model: "clef-flash" }, { model: "jev" }, ["openai", "cloudflare"]],
    ["the judge is switched on", { enabled: false }, { enabled: true }, ["openai"]],
  ])("stays with the companies the host agreed to when %s during the game", async (_, before, after, agreed) => {
    vi.stubEnv("TYPESAFE_API_KEY", "ts-fixture");
    writeQuestions.mockResolvedValue(madeFromTopic);
    const { answer, longShot, configure, lastState, seenBy } = meeting();
    await configure({ enabled: true, ...before });
    await longShot({ topic: "Atlantis", prompts: 3 }, agreed);
    decide.mockClear();

    await configure(after);
    expect(lastState()).not.toHaveProperty("answersGoTo");
    expect(await answer("ana", offList, ["openai", "cloudflare", "typesafe"])).toEqual({ success: true });
    expect(decide).not.toHaveBeenCalled();
    expect(seenBy("ana")).toMatchObject({ answer: null, lastMiss: { reason: "unknown" } });
  });

  it("goes with an answer to a judge the host agreed to, also after a change", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "ts-fixture");
    writeQuestions.mockResolvedValue(madeFromTopic);
    const { answer, longShot, configure, lastState, seenBy } = meeting();
    await longShot({ topic: "Atlantis", prompts: 3 }, ["openai", "cloudflare", "typesafe"]);
    await configure({ model: "jev" });
    expect(lastState().answersGoTo).toBe("typesafe");
    decide.mockClear();
    await answer("ana", offList, ["typesafe"]);
    expect(JSON.stringify(decide.mock.calls)).toContain("Atlantis");
    expect(seenBy("ana").answer?.text).toBe(offList);
  });

  it("reaches analytics only as a yes or no", async () => {
    writeQuestions.mockResolvedValue(madeFromTopic);
    const { longShot } = meeting();
    await longShot({ topic: "Atlantis", prompts: 3 }, ["openai", "cloudflare"]);
    const sent = captureGameEvent.mock.calls.map(([event]) => event as { event: string; properties: object });
    expect(sent.find(({ event }) => event === "game_started")?.properties).toMatchObject({
      config_prompts: 3,
      has_topic: true,
    });
    expect(JSON.stringify(sent)).not.toContain("Atlantis");
  });

  it("is not asked about when the host wrote none", async () => {
    const { start } = meeting();
    const response = await start({ gameId: "trivia", options: { topic: "  " } });
    expect(response).not.toHaveProperty("code");
    expect(writeQuestions).toHaveBeenCalledTimes(1);
  });
});

describe("the state of a game", () => {
  it("names each game apart, also two of the same kind", async () => {
    const { room, start, lastState } = meeting();
    await start({ gameId: "long-shot" });
    const { instanceId } = lastState();
    room.gameSession = null;
    await start({ gameId: "long-shot" });
    expect(instanceId).toEqual(expect.any(String));
    expect(lastState().instanceId).not.toBe(instanceId);
  });
});

describe("a Long Shot answer that is not on the list", () => {
  it("tells players which company would judge it, and says when that changes", async () => {
    const { start, lastState, configure } = meeting();
    await start({ gameId: "long-shot" });
    expect(lastState().answersGoTo).toBe("cloudflare");
    await configure({ model: "gpt-6-luna" });
    expect(lastState().answersGoTo).toBe("openai");
    await configure({ enabled: false });
    expect(lastState()).not.toHaveProperty("answersGoTo");
  });

  it("says so too when the assistant changed the setting for a host", async () => {
    vi.useRealTimers();
    const { start, lastState, configureByAssistant } = meeting();
    await start({ gameId: "long-shot" });
    expect(await configureByAssistant({ model: "gpt-6-luna" })).toBe(200);
    expect(lastState().answersGoTo).toBe("openai");
  });

  it("names no company in a game without a judge", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const { start, lastState } = meeting();
    expect(await start({ gameId: "trivia" })).toMatchObject({ success: true });
    expect(lastState()).not.toHaveProperty("answersGoTo");
  });

  it("is not sent for a player who did not agree, and counts as not on the list", async () => {
    const { answer, longShot, seenBy } = meeting();
    await longShot();
    expect(await answer("ana", offList)).toEqual({ success: true });
    expect(await answer("ana", offList, ["openai"])).toEqual({ success: true });
    expect(decide).not.toHaveBeenCalled();
    expect(seenBy("ana")).toMatchObject({ answer: null, lastMiss: { reason: "unknown" } });

    await answer("host", offList, ["cloudflare"]);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(seenBy("host").answer?.text).toBe(offList);
  });

  it("waits for a new yes when the company changes during a game", async () => {
    const { answer, longShot, configure } = meeting();
    await longShot();
    await configure({ model: "gpt-6-luna" });
    await answer("ana", offList, ["cloudflare"]);
    expect(decide).not.toHaveBeenCalled();
    await answer("ana", offList, ["cloudflare", "openai"]);
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it("is not passed on to another company with the next player's answer", async () => {
    const { room, answer, longShot, configure } = meeting();
    await longShot({ mode: "fuse" });
    const holder = () =>
      (room.gameSession!.getPublicState().view as LongShotView).turnPlayerId as "host" | "ana";
    await answer(holder(), offList, ["cloudflare"]);
    await answer(holder(), "Quokka plum", ["cloudflare"]);
    expect(JSON.stringify(decide.mock.calls[1])).toContain(offList);

    await configure({ model: "gpt-6-luna" });
    await answer(holder(), "Vlei cherry", ["openai"]);
    const toOpenAi = JSON.stringify(decide.mock.calls[2]);
    expect(toOpenAi).toContain("Vlei cherry");
    expect(toOpenAi).not.toMatch(/Zzyzx|Quokka/);
  });

  it("goes out without a word about which listed answers others gave", async () => {
    const { room, answer, longShot } = meeting();
    await longShot({ mode: "fuse" });
    const view = () => room.gameSession!.getPublicState().view as LongShotView;
    const holder = () => view().turnPlayerId as "host" | "ana";
    const question = LONG_SHOT_BANK.find(({ prompt }) => prompt === view().prompt)!;
    await answer(holder(), question.obvious[0]);
    await answer(holder(), offList, ["cloudflare"]);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0][0].questions).not.toHaveProperty("repeat");
  });
});
