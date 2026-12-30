import { ROOM_AI_ENV_FIELDS } from "@conclave/ai/room-server";
import { parseRoomAiFeatureSettings, resolveAiFeatureSettings, type AiFeature } from "@conclave/ai/room-settings";
import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import { Admin } from "../config/classes/Admin.js";
import type { Room } from "../config/classes/Room.js";
import { RoomAiCredentials } from "../server/roomAiCredentials.js";
import { createSfuApp } from "../server/http/createApp.js";
import { createSfuState } from "../server/state.js";
import { registerRoomAiHandlers } from "../server/socket/handlers/roomAiHandlers.js";
import { registerChatHandlers } from "../server/socket/handlers/chatHandlers.js";
import type { ConnectionContext } from "../server/socket/context.js";
import { createChatImageUploadToken, verifyChatImageUploadToken } from "../server/chatImages.js";
import type { AiConsentCompany } from "@conclave/meeting-core/ai-consent";
import type { ModerateChatImageOptions } from "../server/chatImageModeration.js";

const servers: Server[] = [];
beforeEach(() => {
  for (const field of ROOM_AI_ENV_FIELDS) vi.stubEnv(field, "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
  );
});

function fixture() {
  const socket = { id: "socket", on: vi.fn() };
  const member = { id: "member", isObserver: false, socket };
  const room = {
    id: "room",
    clientId: "client",
    channelId: "client:room",
    getClient: vi.fn((id: string) => (id === member.id ? member : undefined)),
    aiCredentials: new RoomAiCredentials(),
    areImageAttachmentsEnabled: true,
    isChatLocked: false,
    addChatImageAsset: vi.fn(() => ({ ok: true })),
  };
  return { socket, member, room };
}

function answerProviders(status: number, body: unknown = {}) {
  const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

type Handlers = Record<string, (...args: unknown[]) => unknown>;

function joined() {
  const { socket, member, room } = fixture();
  const emit = vi.fn();
  registerRoomAiHandlers({
    socket,
    currentRoom: room,
    currentClient: member,
    io: { to: () => ({ emit }) },
  } as unknown as ConnectionContext);
  const handlers = Object.fromEntries(socket.on.mock.calls) as Handlers;
  const configure = (data: Record<string, unknown>) =>
    new Promise<unknown>((resolve) => { void handlers["ai:configure"]({ roomId: "room", ...data }, resolve); });
  return { member, room, emit, handlers, configure };
}

describe("room AI credentials", () => {
  it.each([
    ["a feature's model", { feature: "transcription", settings: { model: "saaras:v3" } }],
    ["a key", { provider: "anthropic", apiKey: "sk-ant-notes" }],
  ])("answers the person who saved %s before it tells the room", async (_, change) => {
    answerProviders(200, { data: [] });
    const { member, emit, handlers } = joined();
    Object.setPrototypeOf(member, Admin.prototype);
    const heard: string[] = [];
    emit.mockImplementation((event: string) => heard.push(event));
    await handlers["ai:configure"]({ roomId: "room", ...change }, (result: object) => heard.push(...Object.keys(result)));
    expect(heard).toEqual(["state", "ai:changed"]);
  });

  it("preserves a Chat model saved before the first Notes key contribution", async () => {
    answerProviders(200, { data: [{ id: "claude-haiku-5-5" }] });
    const { room, configure } = joined();
    room.aiCredentials.configureFeature("assistant", { model: "gpt-6.1-sol" }, "host", true);
    expect(await configure({ provider: "anthropic", apiKey: "sk-ant-notes", model: "claude-haiku-5-5" })).not.toHaveProperty("error");
    expect(room.aiCredentials.featureSettings.assistant?.model).toBe("gpt-6.1-sol");
    expect(room.aiCredentials.assistantModel).toBeNull();
  });
  it("authorizes each feature against its effective provider and keeps models independent", () => {
    const keys = new RoomAiCredentials();
    keys.set("anthropic", "sk-ant-owner", "owner", false);
    keys.configureFeature("minutes", {model: "claude-opus-5-5", maxOutputTokens: 64000}, "owner", false);
    expect(keys.featureSettings.minutes).toEqual({model: "claude-opus-5-5", maxOutputTokens: 64000});
    expect(keys.featureSettings.games).toBeUndefined();
    const initial = keys.assistantModel;
    keys.configureFeature("assistant", {model: "claude-haiku-5-5"}, "owner", false);
    expect(keys.assistantModel).toBe(initial);
    expect(() => keys.configureFeature("games", {model: "gpt-6-luna"}, "owner", false)).toThrow("Only a host");
    expect(() => keys.configureFeature("minutes", {maxOutputTokens: 32000}, "peer", false)).toThrow("Only a host");
    expect(() => keys.configureFeature("minutes", {maxOutputTokens: 32000}, "owner", false, {ANTHROPIC_API_KEY: "deployment"})).toThrow("Only a host");
    keys.configureFeature("games", {model: "gpt-6-luna", researchTokens: 20000}, "host", true);
    expect(keys.featureSettings.games?.researchTokens).toBe(20000);
    expect(JSON.stringify(keys.status({}))).not.toContain("sk-ant-owner");
    keys.clear();
    expect(keys.featureSettings).toEqual({});
  });
  it("publishes valid feature settings for legacy sub-second deployment timeouts", () => {
    const previous = config.gameAi.timeoutMs;
    try {
      config.gameAi.timeoutMs = 1000;
      const keys = new RoomAiCredentials();
      keys.configureFeature("assistant", {enabled: false}, "host", true);
      const metadata = keys.status({});
      expect(parseRoomAiFeatureSettings(metadata.features)).toMatchObject({assistant: {enabled: false}, games: {timeoutMs: 1000}});
    } finally { config.gameAi.timeoutMs = previous; }
  });

  it("shares a key only after its provider accepts it", async () => {
    const { room, emit, configure } = joined();
    answerProviders(401);
    expect(await configure({ provider: "openai", apiKey: "sk-wrong" })).toEqual({ error: "OpenAI didn't accept this key." });
    answerProviders(503);
    expect(await configure({ provider: "openai", apiKey: "sk-unlucky" })).toEqual({ error: "Couldn't reach OpenAI. Try again." });
    expect(room.aiCredentials.get("openai")).toBeUndefined();
    expect(emit).not.toHaveBeenCalled();
    answerProviders(200, { data: [{ id: "gpt-6-luna" }] });
    expect(await configure({ provider: "openai", apiKey: "sk-right" })).toMatchObject({
      state: { openai: { source: "room", ownerId: "member", model: "gpt-6-luna" }, assistantModel: "gpt-6-luna" },
    });
    expect(room.aiCredentials.get("openai")).toBe("sk-right");
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("does not send a key to a provider when the sender may not replace the saved one", async () => {
    const fetcher = answerProviders(200, { data: [] });
    const { room, configure } = joined();
    room.aiCredentials.set("openai", "sk-saved", "somebody-else", false);
    expect(await configure({ provider: "openai", apiKey: "sk-mine" })).toHaveProperty("error");
    expect(await configure({ provider: "anthropic", apiKey: "sk-not-anthropic" })).toHaveProperty("error");
    expect(fetcher).not.toHaveBeenCalled();
    expect(room.aiCredentials.get("openai")).toBe("sk-saved");
  });

  it("drops a checked key when the sender left or lost the race while it was checked", async () => {
    const pending: Array<() => void> = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => pending.push(() => resolve(Response.json({ data: [] }))))));
    const { room, member, configure } = joined();
    const raced = configure({ provider: "openai", apiKey: "sk-second" });
    room.aiCredentials.set("openai", "sk-first", "somebody-else", false);
    pending.splice(0).forEach((finish) => finish());
    expect(await raced).toEqual({ error: "Only the key's contributor or a host can change it." });
    expect(room.aiCredentials.get("openai")).toBe("sk-first");
    const departed = configure({ provider: "anthropic", apiKey: "sk-ant-late" });
    member.isObserver = true;
    pending.splice(0).forEach((finish) => finish());
    expect(await departed).toEqual({ error: expect.stringContaining("connection changed") as unknown });
    expect(room.aiCredentials.get("anthropic")).toBeUndefined();
  });

  it("keeps the latest key change when an older check finishes after it", async () => {
    const pending = new Map<string, () => void>();
    vi.stubGlobal("fetch", vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((resolve) => {
      const key = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
      pending.set(key, () => resolve(Response.json({ data: [{ id: "gpt-6.1-sol" }] })));
    })));
    const { room, configure } = joined();
    room.aiCredentials.set("openai", "sk-saved", "member", false);

    const removedMeanwhile = configure({ provider: "openai", apiKey: "sk-late" });
    expect(await configure({ provider: "openai", remove: true })).not.toHaveProperty("error");
    pending.get("sk-late")!();
    expect(await removedMeanwhile).toEqual({ error: expect.stringContaining("changed while") as unknown });
    expect(room.aiCredentials.get("openai")).toBeUndefined();

    const older = configure({ provider: "openai", apiKey: "sk-older" });
    const newer = configure({ provider: "openai", apiKey: "sk-newer" });
    pending.get("sk-newer")!();
    expect(await newer).not.toHaveProperty("error");
    pending.get("sk-older")!();
    expect(await older).toEqual({ error: expect.stringContaining("changed while") as unknown });
    expect(room.aiCredentials.get("openai")).toBe("sk-newer");
  });

  it.each([
    ["the server picks", {}, {}],
    ["the website suggests", { model: "gpt-6-luna" }, { model: "gpt-6.1-sol" }],
  ])("moves the model %s to one the replacement key can use", async (_, first, second) => {
    const { room, configure } = joined();
    answerProviders(200, { data: [{ id: "gpt-6-luna" }] });
    expect(await configure({ provider: "openai", apiKey: "sk-first", ...first })).toMatchObject({ state: { assistantModel: "gpt-6-luna" } });
    answerProviders(200, { data: [{ id: "gpt-6.1-sol" }] });
    expect(await configure({ provider: "openai", apiKey: "sk-second", ...second })).toMatchObject({ state: { assistantModel: "gpt-6.1-sol" } });
    const chosen = await configure({ provider: "openai", model: "gpt-5.6-terra" });
    expect(chosen).toMatchObject({ state: { assistantModel: "gpt-5.6-terra" } });
    expect(await configure({ provider: "openai", apiKey: "sk-third", ...second })).toMatchObject({ state: { assistantModel: "gpt-5.6-terra" } });
    expect(room.aiCredentials.get("openai")).toBe("sk-third");
  });

  it("forgets an automatic model when its key is removed", () => {
    const keys = new RoomAiCredentials();
    keys.set("openai", "sk-fixture", "alice", false);
    keys.remove("openai", "alice", false);
    expect(keys.assistantModel).toBeNull();
    keys.set("anthropic", "sk-ant-fixture", "alice", false);
    expect(keys.assistantModel).toBe("claude-sonnet-5-5");
  });

  it("keeps the first saved room model when concurrent key shares suggest different initial models", async () => {
    const pending: Array<() => void> = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => pending.push(() => resolve(Response.json({ data: [{ id: "gpt-6.2-sol" }, { id: "claude-sonnet-5-6" }] }))))));
    const { room, configure } = joined();
    const shares = [
      configure({ provider: "openai", apiKey: "sk-first-fixture", model: "gpt-6.2-sol" }),
      configure({ provider: "anthropic", apiKey: "sk-ant-second-fixture", model: "claude-sonnet-5-6" }),
    ];
    pending.splice(0).forEach((finish) => finish());
    for (const share of await Promise.all(shares)) expect(share).not.toHaveProperty("error");
    expect(room.aiCredentials.assistantModel).toBe("gpt-6.2-sol");
    expect(await configure({ provider: "anthropic", model: "claude-sonnet-5-6" })).not.toHaveProperty("error");
    expect(room.aiCredentials.assistantModel).toBe("claude-sonnet-5-6");
  });

  it("lets chat, notes and games use a key added for one of them", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    answerProviders(200, { data: [{ id: "claude-sonnet-5-5" }] });
    const notes = joined();
    expect(await notes.configure({ provider: "anthropic", apiKey: "sk-ant-notes", model: null })).toMatchObject({
      state: {
        assistantModel: null,
        features: Object.fromEntries(
          ["assistant", "minutes", "questions", "games"].map((feature) => [feature, { model: "claude-sonnet-5-5" }]),
        ),
      },
    });
    answerProviders(200, { data: [{ id: "gpt-6-luna" }] });
    const chat = joined();
    expect(await chat.configure({ provider: "openai", apiKey: "sk-limited", model: "gpt-6.1-sol" })).toMatchObject({
      state: { assistantModel: "gpt-6-luna" },
    });
  });

  it("does not send game answers to a key that has no text model", () => {
    const keys = new RoomAiCredentials();
    const judge = () => resolveAiFeatureSettings({}, "answers", keys.effectiveFeatureSettings({})).model;
    const before = judge();
    keys.set("openai", "sk-audio-only", "alice", false, {}, { textModels: [] });
    expect(judge()).toBe(before);
    keys.set("openai", "sk-sol-only", "alice", false, {}, { textModels: ["gpt-6.1-sol"] });
    expect(judge()).toBe(before);
    keys.set("openai", "sk-text", "alice", false);
    expect(judge()).toBe("gpt-6-luna");
  });

  it("keeps a chosen judge but does not use it with a key that lacks it", () => {
    const keys = new RoomAiCredentials();
    const judge = (env = {}) => resolveAiFeatureSettings({}, "answers", keys.effectiveFeatureSettings(env));
    const choose = (model: string) => keys.configureFeature("answers", { model }, "host", true);
    const solOnly = { textModels: ["gpt-6.1-sol"] };
    keys.set("openai", "sk-sol-only", "host", true, {}, solOnly);
    expect(() => choose("gpt-6-luna")).toThrow("can't use that model");
    keys.set("openai", "sk-text", "host", true);
    choose("gpt-6-luna");
    expect(judge()).toMatchObject({ model: "gpt-6-luna", enabled: true });
    keys.set("openai", "sk-sol-only", "host", true, {}, solOnly);
    expect(judge()).toMatchObject({ model: "gpt-6-luna", enabled: false });
    expect(judge({ OPENAI_API_KEY: "sk-deployment" }).enabled).toBe(true);
    keys.configureFeature("answers", { model: "gpt-6-luna", enabled: false, timeoutMs: 4_000 }, "host", true);
    expect(judge()).toMatchObject({ model: "gpt-6-luna", enabled: false, timeoutMs: 4_000 });
    expect(() => keys.configureFeature("answers", { enabled: true }, "host", true)).toThrow("can't use that model");
    keys.set("openai", "sk-text", "host", true);
    keys.configureFeature("answers", { enabled: true }, "host", true);
    expect(judge()).toMatchObject({ model: "gpt-6-luna", enabled: true });
  });

  it("stores audio-only room keys without an automatic text selection", async () => {
    answerProviders(200, { data: [{ id: "gpt-realtime-2.1" }] });
    for (const model of [null, undefined]) {
      const { room, configure } = joined();
      expect(await configure({ provider: "openai", apiKey: "sk-audio-only-fixture", model })).toMatchObject({
        state: { openai: { source: "room" }, assistantModel: null },
      });
      expect(room.aiCredentials.get("openai")).toBe("sk-audio-only-fixture");
    }
  });

  it("uses the key someone adds without a second choice", () => {
    const keys = new RoomAiCredentials();
    const model = (feature: AiFeature, env = {}) =>
      resolveAiFeatureSettings({}, feature, keys.effectiveFeatureSettings(env)).model;
    const answers = model("answers");
    keys.set("sarvam", "speech-fixture", "alice", false);
    expect(model("transcription")).toBe("saaras:v3");
    expect(model("answers")).toBe(answers);
    keys.set("openai", "sk-first", "alice", false);
    expect(model("transcription", { OPENAI_API_KEY: "sk-deployment" })).toBe("saaras:v3");
    expect(model("answers")).toBe("gpt-6-luna");
    expect(model("answers", { CLOUDFLARE_AI_API_KEY: "0123456789:deployment" })).toBe(answers);
    keys.set("typesafe", "typesafe-fixture", "alice", false);
    expect(model("answers")).toBe("jev");
    keys.set("anthropic", "sk-ant-second", "alice", false);
    expect(model("minutes")).toBe("gpt-6.1-sol");
    keys.remove("openai", "alice", false);
    for (const feature of ["assistant", "minutes", "questions", "games"] as const) {
      expect(model(feature)).toBe("claude-sonnet-5-5");
    }
  });

  it("gives a feature nobody configured a model its key can use, whatever chat uses", () => {
    const keys = new RoomAiCredentials();
    const model = (feature: AiFeature, env = {}) =>
      resolveAiFeatureSettings({}, feature, keys.effectiveFeatureSettings(env)).model;
    keys.configureFeature("assistant", { model: "gpt-5.6-terra" }, "host", true);
    keys.set("openai", "sk-first", "alice", false, {}, { textModel: "gpt-6-luna" });
    expect(model("assistant")).toBe("gpt-5.6-terra");
    expect(model("minutes")).toBe("gpt-6-luna");
    expect(model("questions")).toBe("gpt-6-luna");
    expect(model("minutes", { OPENAI_API_KEY: "sk-deployment" })).toBe("gpt-6.1-sol");
    keys.set("openai", "sk-audio-only", "alice", false, {}, { textModels: [] });
    keys.set("anthropic", "sk-ant-second", "alice", false);
    expect(model("minutes")).toBe("claude-sonnet-5-5");
  });

  it("never changes a model somebody chose", () => {
    const keys = new RoomAiCredentials();
    keys.set("sarvam", "speech-fixture", "alice", false);
    keys.set("anthropic", "sk-ant-fixture", "alice", false);
    keys.configureFeature("transcription", { model: "gpt-live-transcribe" }, "host", true);
    keys.configureFeature("minutes", { model: "gpt-6-luna" }, "host", true);
    expect(keys.effectiveFeatureSettings({})).toMatchObject({
      transcription: { model: "gpt-live-transcribe" },
      minutes: { model: "gpt-6-luna" },
    });
  });

  it("rejects an in-flight catalog after a key changes and changes back", async () => {
    let complete!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            complete = resolve;
          }),
      ),
    );
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { socket, room, member } = fixture();
    room.aiCredentials.set("openai", "sk-original", "member", false);
    registerRoomAiHandlers({
      socket,
      currentRoom: room,
      currentClient: member,
    } as unknown as ConnectionContext);
    const handlers = Object.fromEntries(socket.on.mock.calls) as Record<
      string,
      (...args: unknown[]) => Promise<void>
    >;
    const ack = vi.fn();
    const pending = handlers["ai:models"]({ roomId: "room" }, ack);
    room.aiCredentials.set("openai", "sk-replacement", "member", false);
    room.aiCredentials.set("openai", "sk-original", "member", false);
    complete(Response.json({ data: [{ id: "gpt-6.1-sol" }] }));
    await pending;
    expect(ack).toHaveBeenLastCalledWith({
      error: "AI keys changed. Refresh models again.",
    });
  });

  it("refreshes the shared catalog for the room but keeps personal-key refreshes private", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: [{ id: "gpt-6.1-sol" }] })),
    );
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { socket, room, member } = fixture();
    room.aiCredentials.set("openai", "sk-shared", "member", false);
    const emit = vi.fn();
    registerRoomAiHandlers({
      socket,
      io: { to: () => ({ emit }) },
      currentRoom: room,
      currentClient: member,
    } as unknown as ConnectionContext);
    const handlers = Object.fromEntries(socket.on.mock.calls) as Record<
      string,
      (...args: unknown[]) => Promise<void>
    >;
    const ack = vi.fn();
    await handlers["ai:models"]({ roomId: "room", refresh: true }, ack);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toBe("ai:changed");
    await handlers["ai:models"](
      {
        roomId: "room",
        provider: "openai",
        apiKey: "sk-personal",
        refresh: true,
      },
      ack,
    );
    expect(emit).toHaveBeenCalledTimes(1);
    expect(room.aiCredentials.get("openai")).toBe("sk-shared");
    expect(
      JSON.stringify([...ack.mock.calls, ...emit.mock.calls]),
    ).not.toContain("sk-");
  });

  it("scopes cached catalogs to effective room credentials and never retains personal overrides", async () => {
    const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ data: [{ id: "gpt-6.1-sol" }] }),
    );
    vi.stubGlobal("fetch", fetcher);
    const keys = new RoomAiCredentials();
    keys.set("openai", "sk-room", "alice", false);
    await keys.models("openai", {});
    await keys.models("openai", {});
    expect(fetcher).toHaveBeenCalledTimes(1);
    await keys.models("openai", {}, { apiKey: "sk-personal" });
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
      headers: { authorization: "Bearer sk-personal" },
    });
    expect(keys.get("openai")).toBe("sk-room");
    await keys.models("openai", {});
    expect(fetcher).toHaveBeenCalledTimes(2);
    keys.set("openai", "sk-replacement", "alice", false);
    await keys.models("openai", {});
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
      headers: { authorization: "Bearer sk-replacement" },
    });
    await keys.models("openai", {}, { refresh: true });
    expect(fetcher).toHaveBeenCalledTimes(4);
    keys.remove("openai", "alice", false);
    expect((await keys.models("openai", {})).source).toBe("built-in");
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(keys)).not.toContain("sk-");
    keys.clear();
  });

  it("only returns model metadata to current room members, including after an asynchronous lookup", async () => {
    let complete!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            complete = resolve;
          }),
      ),
    );
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { socket, room, member } = fixture();
    room.aiCredentials.set("openai", "sk-room", "member", false);
    registerRoomAiHandlers({
      socket,
      currentRoom: room,
      currentClient: member,
    } as unknown as ConnectionContext);
    const handlers = Object.fromEntries(socket.on.mock.calls) as Record<
      string,
      (...args: unknown[]) => Promise<void>
    >;
    const ack = vi.fn();
    await handlers["ai:models"]({ roomId: "different-room" }, ack);
    expect(ack).toHaveBeenLastCalledWith({
      error: expect.stringContaining("meeting changed") as unknown,
    });
    const pending = handlers["ai:models"]({ roomId: "room" }, ack);
    member.isObserver = true;
    complete(Response.json({ data: [{ id: "gpt-6.1-sol" }] }));
    await pending;
    expect(ack).toHaveBeenLastCalledWith({
      error: expect.stringContaining("connection changed") as unknown,
    });
    expect(JSON.stringify(ack.mock.calls)).not.toContain("sk-room");
  });
  it("requires a host for unconfigured or deployment-backed model choices", () => {
    const keys = new RoomAiCredentials();
    expect(() => keys.setModel("gpt-5.6-sol", "attendee", false)).toThrow(
      "Only a host",
    );
    const env = { OPENAI_API_KEY: "sk-deployment" };
    keys.set("openai", "sk-contribution", "attendee", false, env);
    expect(keys.assistantModel).toBeNull();
    expect(() => keys.setModel("gpt-5.6-sol", "attendee", false, env)).toThrow(
      "Only a host",
    );
    keys.setModel("gpt-5.6-sol", "host", true, env);
    expect(keys.assistantModel).toBe("gpt-5.6-sol");
  });
  it("selects the first contributed provider, shares model changes, and keeps contributor permissions", () => {
    const keys = new RoomAiCredentials();
    keys.set("sarvam", "speech-fixture", "alice", false);
    expect(keys.assistantModel).toBeNull();
    keys.set("anthropic", "sk-ant-fixture", "alice", false);
    expect(keys.status({}).assistantModel).toBe("claude-sonnet-5-5");
    keys.setModel("claude-haiku-5-5", "alice", false);
    expect(keys.status({}).assistantModel).toBe("claude-haiku-5-5");
    expect(() => keys.setModel("claude-opus-5-5", "bob", false)).toThrow(
      "contributor",
    );
    expect(() => keys.setModel("unregistered-model", "alice", false)).toThrow(
      "supported",
    );
    keys.setModel("claude-opus-5-5", "host", true);
    expect(keys.status({}).assistantModel).toBe("claude-opus-5-5");
  });

  it("preserves the selected assistant model after its key is removed", () => {
    const keys = new RoomAiCredentials();
    keys.set("openai", "sk-fixture", "bob", false);
    keys.set("anthropic", "sk-ant-fixture", "alice", false);
    keys.setModel("claude-opus-5-5", "alice", false);
    keys.remove("anthropic", "alice", false);
    expect(keys.assistantModel).toBe("claude-opus-5-5");
    keys.clear();
    expect(keys.assistantModel).toBeNull();
  });

  it("isolates providers and rooms, limits management to contributors/hosts, and hides keys from snapshots", () => {
    const a = new RoomAiCredentials();
    const b = new RoomAiCredentials();
    a.set("openai", " sk-room-only ", "alice", false);
    a.set("anthropic", "sk-ant-room-only", "bob", false);
    expect(a.get("openai")).toBe("sk-room-only");
    expect(b.get("openai")).toBeUndefined();
    expect(() => a.set("openai", "sk-ant-wrong", "alice", false)).toThrow(
      "valid OpenAI",
    );
    expect(() => a.remove("openai", "bob", false)).toThrow("contributor");
    expect(() => a.set("openai", "sk-replace", "bob", false)).toThrow(
      "contributor",
    );
    expect(a.status({})).toMatchObject({
      openai: { source: "room", ownerId: "alice" },
      anthropic: { source: "room", ownerId: "bob" },
      sarvam: { source: null },
    });
    expect(
      JSON.stringify({ credentials: a, state: a.status({}) }),
    ).not.toContain("sk-");
    expect(a.status({ OPENAI_API_KEY: "sk-deployment" }).openai).toEqual({
      source: "deployment",
    });
    a.remove("openai", "host", true);
    expect(a.get("openai")).toBeUndefined();
    a.clear();
    expect(a.get("anthropic")).toBeUndefined();
  });

  it("binds socket configuration to active members and broadcasts metadata only", async () => {
    answerProviders(200, { data: [{ id: "gpt-6.1-sol" }] });
    const { room, member, emit, handlers, configure } = joined();
    expect(await configure({ provider: "openai", apiKey: "sk-donation" })).toMatchObject({
      state: { openai: { source: "room", ownerId: "member" } },
    });
    expect(JSON.stringify(emit.mock.calls)).not.toContain("sk-donation");
    expect(room.aiCredentials.get("openai")).toBe("sk-donation");
    expect(await configure({ provider: "anthropic", apiKey: "sk-ant-new", model: "gpt-5.6-terra" })).toHaveProperty("error");
    expect(room.aiCredentials.get("anthropic")).toBeUndefined();
    expect(await configure({ provider: "openai", model: "gpt-5.6-luna" })).toMatchObject({
      state: { assistantModel: "gpt-5.6-luna" },
    });
    member.isObserver = true;
    expect(await configure({ provider: "openai", remove: true })).toEqual({ error: expect.stringContaining("Join") as unknown });
    member.isObserver = false;
    room.getClient.mockReturnValue(undefined);
    expect(await configure({ provider: "openai", remove: true })).toEqual({ error: expect.stringContaining("Join") as unknown });
    expect(room.aiCredentials.get("openai")).toBe("sk-donation");
    expect(() => handlers["ai:settings"]()).not.toThrow();
  });
});

async function start() {
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("TRANSCRIPT_TOKEN_SECRET", "worker-secret");
  const { room, member } = fixture();
  const state = createSfuState();
  state.rooms.set(room.channelId, room as unknown as Room);
  const moderateImage = vi.fn(async (_options: ModerateChatImageOptions) => ({
    blocked: false,
    categories: [] as string[],
  }));
  const app = createSfuApp({
    state,
    config: {
      ...config,
      sfuSecret: "server-secret",
      openAi: { ...config.openAi, apiKey: "" },
    },
    moderateImage,
  });
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No TCP port");
  const url = `http://127.0.0.1:${address.port}`;
  const identity = {
    roomId: room.id,
    clientId: room.clientId,
    channelId: room.channelId,
    userId: member.id,
    providers: ["openai"],
  };
  const read = (secret: string, overrides = {}) =>
    fetch(`${url}/internal/ai/credentials`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-room-ai-secret": secret,
      },
      body: JSON.stringify({ ...identity, ...overrides }),
    });
  return { room, member, url, read, moderateImage };
}

describe("server-only room credential access", () => {
  it("uses live membership and permission checks for assistant settings tools and voice access", async () => {
    const {room, member, url, read} = await start();
    room.aiCredentials.set("anthropic", "sk-ant-tool-private", member.id, false);
    const configure = (secret: string, extra: Record<string, unknown> = {}) => fetch(`${url}/internal/ai/settings`, {method: "POST", headers: {"content-type": "application/json", "x-room-ai-secret": secret}, body: JSON.stringify({roomId: room.id, clientId: room.clientId, channelId: room.channelId, userId: member.id, feature: "minutes", settings: {model: "claude-opus-5-5", researchTokens: 24000}, ...extra})});
    expect((await configure("")).status).toBe(401);
    expect((await configure("server-secret", {userId: "departed"})).status).toBe(403);
    expect((await configure("server-secret", {feature: "games", settings: {model: "gpt-6-luna"}, isAdmin: true})).status).toBe(403);
    const response = await configure("server-secret");
    expect(response.status).toBe(200);
    const metadata = await response.text();
    expect(metadata).toContain("claude-opus-5-5");
    expect(metadata).not.toContain("sk-ant-tool-private");
    expect((await read("server-secret", {requireHost: true})).status).toBe(403);
    Object.setPrototypeOf(member, Admin.prototype);
    expect((await configure("server-secret", {feature: "games", settings: {model: "gpt-6-luna"}})).status).toBe(200);
    expect((await read("server-secret", {requireHost: true})).status).toBe(200);
    member.isObserver = true;
    expect((await configure("server-secret")).status).toBe(403);
  });
  it("returns the authoritative provider endpoint with the selected room credential", async () => {
    const { room, member, read } = await start();
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://room-provider.example");
    room.aiCredentials.set("anthropic", "sk-ant-room", member.id, false);
    const response = await read("server-secret", { providers: ["anthropic"] });
    expect(await response.json()).toMatchObject({
      ANTHROPIC_API_KEY: "sk-ant-room",
      ANTHROPIC_BASE_URL: "https://room-provider.example",
    });
  });

  it("requires a shared server secret and exact active room identity", async () => {
    const { room, member, read } = await start();
    room.aiCredentials.set("openai", "sk-donation", member.id, false);
    room.aiCredentials.set("anthropic", "sk-ant-donation", member.id, false);
    expect((await read("")).status).toBe(401);
    expect((await read("browser-room-token")).status).toBe(401);
    expect(
      (await read("server-secret", { clientId: "other-client" })).status,
    ).toBe(403);
    expect((await read("server-secret", { roomId: "other-room" })).status).toBe(
      403,
    );
    expect((await read("server-secret", { userId: "departed" })).status).toBe(
      403,
    );
    member.isObserver = true;
    expect((await read("server-secret")).status).toBe(403);
    member.isObserver = false;
    for (const secret of ["server-secret", "worker-secret"]) {
      const response = await read(secret);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        OPENAI_API_KEY: "sk-donation",
        CONCLAVE_AI_SETTINGS: JSON.stringify(room.aiCredentials.effectiveFeatureSettings({})),
        CONCLAVE_ASSISTANT_MODEL: "gpt-6.1-sol",
      });
    }
    vi.stubEnv("OPENAI_API_KEY", "sk-deployment");
    expect(await (await read("server-secret")).json()).toEqual({
      OPENAI_API_KEY: "sk-deployment",
      CONCLAVE_AI_SETTINGS: JSON.stringify(room.aiCredentials.effectiveFeatureSettings({})),
      CONCLAVE_ASSISTANT_MODEL: "gpt-6.1-sol",
    });
  });

  it("uses the room OpenAI key for image safety and continues to reject flagged images", async () => {
    const { room, member, url, moderateImage } = await start();
    room.aiCredentials.set("openai", "sk-image-safety", member.id, false);
    const upload = async () => {
      const token = createChatImageUploadToken(
        "server-secret",
        room.channelId,
        member.id,
        ["openai"],
      );
      return fetch(`${url}/chat-images`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "image/png",
        },
        body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      });
    };
    const response = await upload();
    expect(response.status).toBe(201);
    expect(moderateImage).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "sk-image-safety", timeoutMs: config.chatImageModeration.timeoutMs }),
    );
    expect(moderateImage.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    expect(await response.text()).not.toContain("sk-image-safety");
    moderateImage.mockResolvedValueOnce({
      blocked: true,
      categories: ["violence"],
    });
    expect((await upload()).status).toBe(422);
    expect(room.addChatImageAsset).toHaveBeenCalledTimes(1);
  });

  it("accepts images without a safety check when no safety model is configured or it is disabled", async () => {
    const { room, member, url, moderateImage } = await start();
    const upload = () =>
      fetch(`${url}/chat-images`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${createChatImageUploadToken("server-secret", room.channelId, member.id)}`,
          "content-type": "image/png",
        },
        body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      });

    const unconfigured = await upload();
    expect(unconfigured.status).toBe(201);
    const body = (await unconfigured.json()) as { image?: { mimeType?: string } };
    expect(body.image).toMatchObject({ mimeType: "image/png" });

    room.aiCredentials.set("openai", "sk-image-safety", member.id, false);
    room.aiCredentials.configureFeature("images", { enabled: false }, "host", true);
    expect((await upload()).status).toBe(201);

    expect(moderateImage).not.toHaveBeenCalled();
    expect(room.addChatImageAsset).toHaveBeenCalledTimes(2);
  });

  it("authorizes image uploads without requiring a safety model key", () => {
    const { room, member } = fixture();
    const socket = { id: "socket", on: vi.fn(), handshake: { headers: { host: "sfu.test" } }, secure: false };
    registerChatHandlers({ socket, currentRoom: room, currentClient: member, io: { to: () => ({ emit: vi.fn() }) } } as unknown as ConnectionContext);
    const handlers = Object.fromEntries(socket.on.mock.calls) as Record<string, (...args: unknown[]) => void>;
    const callback = vi.fn();
    handlers["chat:imageUploadAuthorize"]({}, callback);
    expect(room.aiCredentials.get("openai")).toBeFalsy();
    const response = callback.mock.calls[0][0] as { token?: unknown; uploadUrl?: unknown; error?: unknown };
    expect(response.error).toBeUndefined();
    expect(typeof response.token).toBe("string");
    expect(response.uploadUrl).toBe("http://sfu.test/chat-images");
  });

  it("sends an image to the safety check only after its sender agreed to OpenAI", async () => {
    const { room, member, url, moderateImage } = await start();
    const socket = { id: "socket", on: vi.fn(), handshake: { headers: { host: new URL(url).host } } };
    registerChatHandlers({ socket, currentRoom: room, currentClient: member, io: { to: () => ({ emit: vi.fn() }) } } as unknown as ConnectionContext);
    const handlers = Object.fromEntries(socket.on.mock.calls) as Record<string, (...args: unknown[]) => void>;
    const authorize = (agreedCompanies?: string[]) => {
      const answer = vi.fn();
      handlers["chat:imageUploadAuthorize"]({ agreedCompanies }, answer);
      return answer.mock.calls[0][0] as { token?: string };
    };
    const upload = (agreedCompanies: AiConsentCompany[]) =>
      fetch(`${url}/chat-images`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${createChatImageUploadToken("server-secret", room.channelId, member.id, agreedCompanies)}`,
          "content-type": "image/png",
        },
        body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      });
    expect(authorize().token).toEqual(expect.any(String));

    room.aiCredentials.set("openai", "sk-image-safety", member.id, false);
    const refusal = { code: "ai_consent_required", companies: ["openai"] };
    expect(authorize()).toEqual(refusal);
    expect(authorize(["anthropic"])).toEqual(refusal);
    const agreed = authorize(["openai"]).token!;
    expect(verifyChatImageUploadToken(config.sfuSecret, agreed)?.agreedCompanies).toEqual(["openai"]);

    const refused = await upload([]);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(refusal);
    expect(moderateImage).not.toHaveBeenCalled();
    expect(room.addChatImageAsset).not.toHaveBeenCalled();
    expect((await upload(["openai"])).status).toBe(201);
    expect(moderateImage).toHaveBeenCalledTimes(1);
  });

  it("still rejects uploads when a configured safety check fails", async () => {
    const { room, member, url, moderateImage } = await start();
    room.aiCredentials.set("openai", "sk-image-safety", member.id, false);
    moderateImage.mockRejectedValueOnce(new Error("provider down"));
    const response = await fetch(`${url}/chat-images`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${createChatImageUploadToken("server-secret", room.channelId, member.id, ["openai"])}`,
        "content-type": "image/png",
      },
      body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]),
    });
    expect(response.status).toBe(503);
    expect(room.addChatImageAsset).not.toHaveBeenCalled();
  });

  it("aborts abandoned image safety checks without storing an orphan attachment", async () => {
    const {room, member, url, moderateImage} = await start();
    room.aiCredentials.set("openai", "sk-image-safety", member.id, false);
    let signal!: AbortSignal;
    let finish!: () => void;
    moderateImage.mockImplementationOnce((options: ModerateChatImageOptions) => {
      signal = options.signal!;
      return new Promise(resolve => { finish = () => resolve({blocked: false, categories: []}); });
    });
    const controller = new AbortController();
    const upload = fetch(`${url}/chat-images`, {method: "POST", signal: controller.signal, headers: {authorization: `Bearer ${createChatImageUploadToken("server-secret", room.channelId, member.id, ["openai"])}`, "content-type": "image/png"}, body: Buffer.from([137,80,78,71,13,10,26,10,0])}).catch(() => null);
    await vi.waitFor(() => expect(moderateImage).toHaveBeenCalledTimes(1));
    controller.abort();
    await upload;
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
    finish();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(room.addChatImageAsset).not.toHaveBeenCalled();
  });
});
