import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AI_CONSENT_COMPANIES } from "@conclave/meeting-core/ai-consent";
import type { Env } from "../transcript-worker/src/types";
import { TranscriptRoom } from "../transcript-worker/src/room";
import { signTranscriptToken } from "./transcript-token";
import { AUDIO, FakeProviderSocket, openAiCommitted, openAiFinal } from "./transcript-room-rig";

vi.mock("@conclave/ai/room-server", async (original) => ({
  ...(await original<object>()),
  fetchRoomAiEnvironment: vi.fn(),
}));

const hour = 3_600_000;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  ["takeover_needed", "global", "v1"],
  ["takeover_needed", "global", "v2"],
  ["live", "controller", "v1"],
  ["live", "global", "v2"],
])("expires %s notes with a %s key across restarts on %s", async (status, keySource, id) => {
  const start = Date.now();
  const store = new Map<string, unknown>([["snapshot", {
    session: {
      status, keySource, roomId: "room", updatedAt: start, startedAt: start,
      transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol", controller: null,
      error: status === "live" ? null : "Transcript controller disconnected.",
    },
    segments: [{ id: "1", text: "private", sequence: 1, startMs: 0, isFinal: true }],
    sequence: 1,
    serviceVersion: { id: "v1", tag: "", timestamp: "" },
  }]]);
  const setAlarm = vi.fn();
  const restart = () => new TranscriptRoom({
    storage: {
      get: async (key: string) => structuredClone(store.get(key)),
      put: async (key: string, value: unknown) => store.set(key, structuredClone(value)),
      delete: async (key: string) => store.delete(key),
      setAlarm,
    },
    waitUntil: vi.fn(),
  } as unknown as DurableObjectState, { CF_VERSION_METADATA: { id, tag: "", timestamp: "" } } as Env);

  vi.setSystemTime(start + hour / 3);
  await restart().alarm();
  expect(store.has("snapshot")).toBe(true);
  expect(setAlarm).toHaveBeenLastCalledWith(start + 6 * hour);
  vi.setSystemTime(start + 6 * hour);
  await restart().alarm();
  expect(store.has("snapshot")).toBe(false);
});

class ClientSocket extends EventTarget {
  accept() {}
  send() {}
  say(message: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  leave() {
    this.dispatchEvent(new Event("close"));
  }
}

const notes = async () => {
  const start = Date.now();
  const store = new Map<string, unknown>();
  let alarmAt = Number.POSITIVE_INFINITY;
  const providers: FakeProviderSocket[] = [];
  let lastSocket!: ClientSocket;
  vi.stubGlobal("WebSocketPair", class {
    0 = {};
    1 = (lastSocket = new ClientSocket());
  });
  const NodeResponse = Response;
  vi.stubGlobal("Response", class extends NodeResponse {
    constructor(body?: BodyInit | null, init?: ResponseInit) {
      super(body, init?.status === 101 ? { status: 200 } : init);
    }
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!String(url).includes("/v1/realtime")) return new NodeResponse("{}", { status: 500 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const webSocket = new FakeProviderSocket(String(url));
    providers.push(webSocket);
    return { status: 101, webSocket };
  }));
  const settle = () => vi.advanceTimersByTimeAsync(50);
  const boot = () => new TranscriptRoom({
    storage: {
      get: async (key: string) => structuredClone(store.get(key)),
      put: async (key: string, value: unknown) => store.set(key, structuredClone(value)),
      delete: async (key: string) => store.delete(key),
      setAlarm: async (at: number) => { alarmAt = at; },
    },
    waitUntil: vi.fn(),
  } as unknown as DurableObjectState, {
    TRANSCRIPT_TOKEN_SECRET: "secret",
    OPENAI_API_KEY: "sk-global",
    TRANSCRIPT_TRANSCRIPTION_LANGUAGE: "en",
  } as Env);
  let room = boot();
  const join = async (userId: string) => {
    const token = await signTranscriptToken({
      userId, sub: userId, displayName: userId, roomId: "room",
      capabilities: { start: true, takeover: true, stop: userId === "host", ask: true, relayAudio: false },
    });
    const response = await room.fetch(new Request(`https://worker.test/rooms/room/ws?token=${token}`));
    expect(response.status).toBe(200);
    await settle();
    return lastSocket;
  };
  const say = async (socket: ClientSocket, message: object) => {
    socket.say({ agreedCompanies: AI_CONSENT_COMPANIES, ...message });
    await settle();
  };
  const at = async (hours: number) => {
    vi.setSystemTime(start + hours * hour);
    if (alarmAt <= Date.now()) {
      alarmAt = Number.POSITIVE_INFINITY;
      await room.alarm();
      await settle();
    }
  };
  const restart = () => { room = boot(); };
  const kept = () => {
    const snapshot = store.get("snapshot") as { segments: { text: string }[] } | undefined;
    return snapshot?.segments.some(({ text }) => text.includes("private")) ?? false;
  };
  const host = await join("host");
  await say(host, {
    type: "session.start", transportMode: "sfu",
    transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol",
  });
  await say(host, { type: "audio.chunk", audio: AUDIO.speech });
  const caption = async (id: string, words: string) => {
    await say(host, { type: "audio.commit" });
    providers.at(-1)!.emit(openAiCommitted(id));
    providers.at(-1)!.emit(openAiFinal(id, words));
    await settle();
  };
  await caption("line", "Something private.");
  expect(kept()).toBe(true);
  return { host, join, say, caption, at, restart, kept };
};

it.each([
  ["a worker restart", async ({ restart, join }) => {
    restart();
    await join("guest");
  }],
  ["the controller's silent reconnect", async ({ host, join }) => {
    host.leave();
    await join("host");
  }],
  ["the controller leaving an idle guest behind", async ({ host }) => {
    host.leave();
    await vi.advanceTimersByTimeAsync(121_000);
  }],
  ["the controller's tab taking its own notes back", async ({ restart, join, say }) => {
    restart();
    const host = await join("host");
    await say(host, { type: "session.takeover", transportMode: "sfu", transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol" });
  }],
  ["quiet audio", ({ host, say }) => say(host, { type: "audio.chunk", audio: AUDIO.silence })],
  ["a question refused for want of a yes", ({ host, say }) =>
    say(host, { type: "qa.ask", id: "q", question: "What was decided?", agreedCompanies: [] })],
  ["a minutes refresh refused for want of a yes", ({ host, say }) =>
    say(host, { type: "minutes.refresh", agreedCompanies: [] })],
  ["a language switch refused for want of a yes", ({ host, say }) =>
    say(host, { type: "session.takeover", transportMode: "sfu", transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol", language: "hi", agreedCompanies: [] })],
] satisfies [string, (room: Awaited<ReturnType<typeof notes>>) => Promise<void>][])(
  "does not let %s restart the six quiet hours while a tab is open", async (_, happens) => {
    const room = await notes();
    await room.join("guest");
    await room.at(5);
    await happens(room);
    expect(room.kept()).toBe(true);
    await room.at(6.1);
    expect(room.kept()).toBe(false);
  },
);

it.each([
  ["speech", { type: "audio.chunk", audio: AUDIO.speech }],
  ["words heard in quiet audio", { type: "audio.chunk", audio: AUDIO.silence }, "Very soft words."],
  ["a question", { type: "qa.ask", id: "q", question: "What was decided?" }],
  ["a minutes refresh", { type: "minutes.refresh" }],
  ["a pause", { type: "session.pause" }],
  ["a language switch", { type: "session.takeover", transportMode: "sfu", transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol", language: "hi" }],
])("keeps the notes six hours after %s, across a restart", async (_, message, words = "") => {
  const room = await notes();
  await room.at(4);
  await room.say(room.host, message);
  if (words) await room.caption("soft", words);
  room.restart();
  await room.join("guest");
  await room.at(9.9);
  expect(room.kept()).toBe(true);
  await room.at(10.1);
  expect(room.kept()).toBe(false);
});
