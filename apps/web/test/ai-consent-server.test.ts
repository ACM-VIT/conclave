import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/conclave/assistant/route";
import { TranscriptRoom } from "../transcript-worker/src/room";
import type {
  LiveTranscriptionConnectOptions,
  LiveTranscriptionSession,
} from "../transcript-worker/src/transcription/types";
import type { Env, PersistedSnapshot, Viewer } from "../transcript-worker/src/types";
import { pcmBase64, voicedPcm } from "./transcript-audio-fixtures";

const { lookup, createSession, connectProvider, generate, answer } = vi.hoisted(() => ({
  lookup: vi.fn(),
  createSession: vi.fn(),
  connectProvider: vi.fn(),
  generate: vi.fn(),
  answer: vi.fn(),
}));
vi.mock("@conclave/ai/room-server", async (original) => ({
  ...(await original<typeof import("@conclave/ai/room-server")>()),
  fetchRoomAiEnvironment: lookup,
}));
vi.mock("@conclave/ai/server", async (original) => ({
  ...(await original<typeof import("@conclave/ai/server")>()),
  createAiTextSession: createSession,
}));
vi.mock("../transcript-worker/src/transcription", async (original) => ({
  ...(await original<typeof import("../transcript-worker/src/transcription")>()),
  connectLiveTranscriptionProvider: connectProvider,
}));
vi.mock("../transcript-worker/src/ai", async (original) => ({
  ...(await original<typeof import("../transcript-worker/src/ai")>()),
  generateMinutes: generate,
  streamQuestionAnswer: answer,
}));

const OPENAI_SPEECH = "gpt-live-transcribe";
const SARVAM_SPEECH = "saaras:v3";
const OPENAI = "gpt-6.1-sol";
const ANTHROPIC = "claude-haiku-5-5";

const useModels = (features: Record<string, object>) =>
  lookup.mockResolvedValue({
    OPENAI_API_KEY: "sk-room",
    SARVAM_API_KEY: "sarvam-room",
    ANTHROPIC_API_KEY: "sk-ant-room",
    CONCLAVE_AI_SETTINGS: JSON.stringify(features),
  });
const openAiOnly = {
  transcription: { model: OPENAI_SPEECH },
  minutes: { model: OPENAI },
  questions: { model: OPENAI },
  assistant: { model: OPENAI },
};
const refusal = (...companies: string[]) => ({ code: "ai_consent_required", companies });

beforeEach(() => useModels(openAiOnly));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("a question to Conclave AI", () => {
  const ask = (body: object) => {
    const token = jwt.sign(
      {
        tokenUse: "conclave:assistant",
        answerId: "answer",
        questionMessageId: "question",
        userId: "sam",
        roomId: "room",
        clientId: "conclave",
        channelId: "room",
        sfuUrl: "https://sfu.example",
      },
      "fixture-secret",
      { algorithm: "HS256", audience: "conclave-web", issuer: "conclave-sfu", expiresIn: "1m" },
    );
    return POST(
      new Request("http://localhost/api/conclave/assistant", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ answerId: "answer", question: "When is the launch?", ...body }),
      }),
    );
  };

  const stream = vi.fn();
  beforeEach(() => {
    vi.stubEnv("SFU_SECRET", "fixture-secret");
    createSession.mockReturnValue({ stream });
    stream.mockImplementation(async function* () {
      yield { type: "complete", text: "Friday", calls: [] };
    });
  });

  it("goes to nobody when the room moved to a company the person did not agree to", async () => {
    useModels({ assistant: { model: ANTHROPIC } });
    const refused = await ask({ agreedCompanies: ["openai"] });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(refusal("anthropic"));
    expect(createSession).not.toHaveBeenCalled();

    const answered = await ask({ agreedCompanies: ["openai", "anthropic"] });
    expect(answered.status).toBe(200);
    await answered.text();
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({ model: ANTHROPIC }));
  });

  it("goes to nobody when the request does not say what the person agreed to", async () => {
    const refused = await ask({});
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(refusal("openai"));
    expect(createSession).not.toHaveBeenCalled();
  });

  it("asks for a missing key first, because without one nothing can be sent", async () => {
    useModels({ assistant: { model: ANTHROPIC } });
    const refused = await ask({ apiKey: "sk-personal-openai" });
    expect(refused.status).toBe(428);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("needs no agreement to answer an issue's approval, which goes to no AI company", async () => {
    const answered = await ask({ githubIssueApproval: { decision: "deny" } });
    expect(answered.status).toBe(200);
    expect(stream).not.toHaveBeenCalled();
  });
});

describe("live notes", () => {
  type Provider = LiveTranscriptionConnectOptions & LiveTranscriptionSession;
  type Sent = {
    type: string;
    status?: string;
    session?: { status: string; startedAt: number | null };
    companies?: string[];
    notesStartedAt?: number | null;
  };
  let providers: Provider[];
  let saved: PersistedSnapshot;

  const open = async ({
    snapshot,
    env = {},
    hasRoute = true,
  }: { snapshot?: PersistedSnapshot; env?: Partial<Env>; hasRoute?: boolean } = {}) => {
    const pending: Promise<unknown>[] = [];
    const room = new TranscriptRoom(
      {
        storage: {
          get: async () => snapshot,
          put: async (_key: string, value: PersistedSnapshot) => {
            saved = structuredClone(value);
          },
          delete: async () => true,
          setAlarm: async () => {},
        },
        waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      } as unknown as DurableObjectState,
      {
        TRANSCRIPT_TOKEN_SECRET: "fixture",
        TRANSCRIPT_TRANSCRIPTION_LANGUAGE: "en",
        TRANSCRIPT_SARVAM_LANGUAGE_CODE: "en-IN",
        ...env,
      } as Env,
    ) as unknown as {
      loaded: Promise<void>;
      viewers: Map<WebSocket, Viewer>;
      minutes: { summary: string };
      segments: object[];
      session: { status: string };
      hasAiMinutes: boolean;
      scheduleMinutes: () => void;
      handleMessage: (viewer: Viewer, raw: string) => Promise<void>;
    };
    await room.loaded;
    await Promise.all(pending);
    const join = (userId: string) => {
      const sent: Sent[] = [];
      const viewer = {
        id: userId,
        userId,
        displayName: userId,
        socket: { send: (raw: string) => sent.push(JSON.parse(raw)) },
        sfuUrl: hasRoute ? "https://sfu.example" : undefined,
        clientId: "conclave",
        channelId: "room",
        capabilities: { start: true, stop: true, takeover: true, ask: true },
        rateLimits: {},
      } as unknown as Viewer;
      room.viewers.set(viewer.socket, viewer);
      return {
        leave: () => room.viewers.delete(viewer.socket),
        heard: () => [...sent],
        say: async (message: object) => {
          sent.length = 0;
          await room.handleMessage(viewer, JSON.stringify(message));
          return [...sent];
        },
        begin: (type: "session.start" | "session.takeover", agreedCompanies?: string[], more = {}) => {
          sent.length = 0;
          return room
            .handleMessage(
              viewer,
              JSON.stringify({
                type,
                requestId: "request-1",
                transcriptModel: OPENAI_SPEECH,
                qaModel: OPENAI,
                transportMode: "sfu",
                agreedCompanies,
                ...more,
              }),
            )
            .then(() => [...sent]);
        },
      };
    };
    return { room, host: join("host"), guest: join("guest") };
  };
  const running = async (options: Parameters<typeof open>[0] = {}) => {
    const meeting = await open(options);
    await meeting.host.begin("session.start", ["openai"]);
    meeting.room.segments = [
      { text: "The launch is on Friday.", startMs: Date.now(), speakerDisplayName: "Ada" },
    ];
    return meeting;
  };
  const statuses = (sent: Sent[]) => sent.flatMap(({ session }) => (session ? [session.status] : []));

  beforeEach(() => {
    providers = [];
    connectProvider.mockImplementation(async (options: LiveTranscriptionConnectOptions) => {
      const provider = {
        ...options,
        provider: options.transcriptModel === SARVAM_SPEECH ? "sarvam" : "openai",
        appendAudio: vi.fn(),
        commitAudio: vi.fn(),
        clearAudio: vi.fn(),
        finishAudio: vi.fn(),
        close: vi.fn(),
      } as Provider;
      providers.push(provider);
      return provider;
    });
    generate.mockResolvedValue(null);
    answer.mockImplementation(async function* () {
      yield "Friday";
    });
  });

  it("do not start with a company the person did not agree to", async () => {
    const { host } = await open();
    useModels({ ...openAiOnly, transcription: { model: SARVAM_SPEECH }, minutes: { model: ANTHROPIC } });
    expect(await host.begin("session.start", ["openai"])).toEqual([
      {
        type: "consent.required",
        request: "session.start",
        requestId: "request-1",
        notesStartedAt: null,
        ...refusal("sarvam", "anthropic", "openai"),
      },
    ]);
    expect(providers).toEqual([]);

    const started = await host.begin("session.start", ["openai", "sarvam", "anthropic"]);
    expect(statuses(started).at(-1)).toBe("live");
    expect(providers.map(({ provider }) => provider)).toEqual(["sarvam"]);
  });

  it("do not start for a request that does not say what the person agreed to", async () => {
    const { host } = await open();
    expect(await host.begin("session.start")).toEqual([
      expect.objectContaining({ type: "consent.required", ...refusal("openai") }),
    ]);
    expect(providers).toEqual([]);
  });

  it("do not name a company whose feature is off", async () => {
    const { host } = await open();
    useModels({ ...openAiOnly, minutes: { model: ANTHROPIC, enabled: false } });
    expect(statuses(await host.begin("session.start", ["openai"])).at(-1)).toBe("live");
  });

  it("start with the new company in a language it knows, although the request was made for the old one", async () => {
    const { host } = await open();
    useModels({ ...openAiOnly, transcription: { model: SARVAM_SPEECH } });
    const forOpenAi = { language: "hi", providerLanguage: "hi" };
    expect(await host.begin("session.start", ["openai"], forOpenAi)).toEqual([
      expect.objectContaining({ type: "consent.required", ...refusal("sarvam", "openai") }),
    ]);
    const started = await host.begin("session.start", ["openai", "sarvam"], forOpenAi);
    expect(statuses(started).at(-1)).toBe("live");
    expect(providers.map(({ providerLanguage }) => providerLanguage)).toEqual(["hi-IN"]);
  });

  it("keep running as they are when a language change would move them to a new company", async () => {
    const { host } = await running();
    useModels({ ...openAiOnly, transcription: { model: SARVAM_SPEECH } });
    const change = { language: "hi", providerLanguage: "hi" };
    expect(await host.begin("session.takeover", ["openai"], change)).toEqual([
      {
        type: "consent.required",
        request: "session.takeover",
        requestId: "request-1",
        notesStartedAt: expect.any(Number) as number,
        ...refusal("sarvam", "openai"),
      },
    ]);
    expect(providers).toHaveLength(1);
    expect(providers[0]!.close).not.toHaveBeenCalled();
    await host.say({ type: "audio.chunk", audio: pcmBase64(voicedPcm(-26)) });
    expect(providers[0]!.appendAudio).toHaveBeenCalled();
  });

  it("stay paused when somebody resumes them who agreed to nothing", async () => {
    const { host, guest } = await running();
    await host.say({ type: "session.pause" });
    useModels({ ...openAiOnly, minutes: { model: ANTHROPIC } });
    expect(await guest.say({ type: "session.resume" })).toEqual([
      expect.objectContaining({
        type: "consent.required",
        request: "session.resume",
        ...refusal("openai", "anthropic"),
      }),
    ]);
    await host.say({ type: "audio.chunk", audio: pcmBase64(voicedPcm(-26)) });
    expect(providers[0]!.appendAudio).not.toHaveBeenCalled();

    const resumed = await guest.say({ type: "session.resume", agreedCompanies: ["openai", "anthropic"] });
    expect(statuses(resumed)).toEqual(["live"]);
  });

  it("stay paused when the room's AI settings cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { host } = await running();
    await host.say({ type: "session.pause" });
    lookup.mockRejectedValue(new Error("Unavailable"));
    expect(await host.say({ type: "session.resume", agreedCompanies: ["openai"] })).toEqual([
      expect.objectContaining({ type: "error" }),
    ]);
  });

  it("send a question to nobody when questions moved to a new company", async () => {
    const { guest } = await running();
    useModels({ ...openAiOnly, questions: { model: ANTHROPIC } });
    const question = { type: "qa.ask", id: "qa-1", question: "When is the launch?" };
    expect(await guest.say({ ...question, agreedCompanies: ["openai"] })).toEqual([
      expect.objectContaining({
        type: "consent.required",
        request: "qa.ask",
        requestId: "qa-1",
        ...refusal("anthropic"),
      }),
    ]);
    expect(answer).not.toHaveBeenCalled();

    const answered = await guest.say({ ...question, agreedCompanies: ["openai", "anthropic"] });
    expect(answered.at(-1)).toMatchObject({ type: "qa.final", status: "done", answer: "Friday" });
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ model: ANTHROPIC }));
  });

  it("are not sent to a new company when somebody refreshes the minutes", async () => {
    const { guest } = await running();
    useModels({ ...openAiOnly, minutes: { model: ANTHROPIC } });
    expect(await guest.say({ type: "minutes.refresh", agreedCompanies: ["openai"] })).toEqual([
      expect.objectContaining({
        type: "consent.required",
        request: "minutes.refresh",
        ...refusal("anthropic"),
      }),
    ]);
    expect(generate).not.toHaveBeenCalled();

    await guest.say({ type: "minutes.refresh", agreedCompanies: ["anthropic"] });
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: ANTHROPIC }));
  });

  it("write the minutes that were already due when a refresh is refused", async () => {
    const { room, guest } = await running();
    vi.useFakeTimers();
    room.hasAiMinutes = true;
    room.scheduleMinutes();
    await guest.say({ type: "minutes.refresh" });
    expect(generate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a question", { type: "qa.ask", id: "qa-1", question: "When?" }, () => answer],
    ["a refresh", { type: "minutes.refresh" }, () => generate],
  ])("send %s to the company that was compared, also when the room moves right after", async (_what, request, sentTo) => {
    const { guest } = await running();
    lookup.mockResolvedValueOnce({
      OPENAI_API_KEY: "sk-room",
      CONCLAVE_AI_SETTINGS: JSON.stringify(openAiOnly),
    });
    useModels({ ...openAiOnly, minutes: { model: ANTHROPIC }, questions: { model: ANTHROPIC } });
    await guest.say({ ...request, agreedCompanies: ["openai"] });
    expect(sentTo()).toHaveBeenCalledTimes(1);
    expect(sentTo()).toHaveBeenCalledWith(expect.objectContaining({ model: OPENAI }));
  });

  describe("read the room's AI settings as somebody who is in the meeting", () => {
    const UNREADABLE = {
      type: "error",
      message: "Room AI settings could not be loaded. Please reconnect and try again.",
    };
    const workerKeys = { OPENAI_API_KEY: "sk-worker", ANTHROPIC_API_KEY: "sk-ant-worker" };
    const LONG_ENOUGH = "We talked about the launch and agreed that it is on Friday. ".repeat(20);
    const restored = async (
      status: "live" | "takeover_needed",
      options: Parameters<typeof open>[0] = {},
    ) => {
      const { host } = await running(options);
      await host.say({ type: "session.pause" });
      const snapshot = structuredClone(saved);
      snapshot.segments = [
        { text: LONG_ENOUGH, startMs: Date.now(), speakerDisplayName: "Ada", isFinal: true },
      ] as PersistedSnapshot["segments"];
      Object.assign(snapshot.session, { status, keySource: status === "live" ? "global" : "controller" });
      const meeting = await open({ ...options, env: workerKeys, snapshot });
      expect(meeting.room.session.status).toBe(status);
      return meeting;
    };
    const writeInBackground = async (room: Awaited<ReturnType<typeof open>>["room"]) => {
      vi.useFakeTimers();
      room.scheduleMinutes();
      await vi.advanceTimersByTimeAsync(60_000);
    };
    const onlyFor = (...userIds: string[]) =>
      lookup.mockImplementation(async ({ identity }: { identity: { userId: string } }) => {
        if (!userIds.includes(identity.userId)) throw Object.assign(new Error("Gone"), { status: 403 });
        return {
          OPENAI_API_KEY: "sk-room",
          ANTHROPIC_API_KEY: "sk-ant-room",
          CONCLAVE_AI_SETTINGS: JSON.stringify({ ...openAiOnly, minutes: { model: ANTHROPIC } }),
        };
      });

    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "info").mockImplementation(() => {});
    });

    it.each(["live", "takeover_needed"] as const)(
      "for a refresh after the worker restarted, with notes that are %s",
      async (status) => {
        const { guest } = await restored(status);
        useModels({ ...openAiOnly, minutes: { model: ANTHROPIC } });
        expect(await guest.say({ type: "minutes.refresh", agreedCompanies: ["openai"] })).toEqual([
          expect.objectContaining({ type: "consent.required", ...refusal("anthropic") }),
        ]);
        expect(generate).not.toHaveBeenCalled();

        await guest.say({ type: "minutes.refresh", agreedCompanies: ["anthropic"] });
        expect(generate).toHaveBeenCalledWith(
          expect.objectContaining({ model: ANTHROPIC, apiKey: "sk-ant-room" }),
        );
      },
    );

    it("for a refresh after the person who started the notes left", async () => {
      const { host, guest } = await running();
      host.leave();
      onlyFor("guest");
      expect(await guest.say({ type: "minutes.refresh", agreedCompanies: ["anthropic"] })).not.toContainEqual(
        expect.objectContaining({ type: "error" }),
      );
      expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: ANTHROPIC }));
    });

    it("for the minutes the worker writes by itself after that person left", async () => {
      const { room, host } = await running();
      host.leave();
      onlyFor("guest");
      room.hasAiMinutes = true;
      await writeInBackground(room);
      expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: ANTHROPIC }));
    });

    it("for the minutes the worker writes by itself while a person is there who may not read them", async () => {
      const { room } = await running();
      onlyFor("guest");
      room.hasAiMinutes = true;
      await writeInBackground(room);
      expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: ANTHROPIC }));
    });

    it("for the minutes the worker writes by itself after it restarted", async () => {
      const { room } = await restored("live");
      useModels({ ...openAiOnly, minutes: { model: ANTHROPIC } });
      await writeInBackground(room);
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({ model: ANTHROPIC, apiKey: "sk-ant-room" }),
      );
    });

    it("and answer a refresh with an error when they cannot be read", async () => {
      const { room, guest } = await running({ env: workerKeys });
      lookup.mockRejectedValue(new Error("Unavailable"));
      expect(await guest.say({ type: "minutes.refresh", agreedCompanies: ["openai"] })).toEqual([UNREADABLE]);
      expect(generate).not.toHaveBeenCalled();
      expect(room.minutes.summary).toBe("");
    });

    it("and write no minutes at all when they cannot be read", async () => {
      const { room } = await restored("live");
      lookup.mockRejectedValue(new Error("Unavailable"));
      await writeInBackground(room);
      expect(generate).not.toHaveBeenCalled();
      expect(room.minutes.summary).toBe("");
    });

    it("and write no minutes after a restart while nobody is there to read them for", async () => {
      const { room, host, guest } = await restored("live");
      host.leave();
      guest.leave();
      await writeInBackground(room);
      expect(generate).not.toHaveBeenCalled();
      expect(room.minutes.summary).toBe("");
    });

    it("and use the worker's own settings only where the meeting has none, also after a restart", async () => {
      const { room, guest } = await restored("live", { env: workerKeys, hasRoute: false });
      lookup.mockClear();
      await guest.say({ type: "minutes.refresh", agreedCompanies: ["openai", "anthropic"] });
      expect(generate).toHaveBeenCalledTimes(1);
      await writeInBackground(room);
      expect(generate).toHaveBeenCalledTimes(2);
      expect(lookup).not.toHaveBeenCalled();
    });
  });

  describe("a yes that comes after other notes took their place", () => {
    const CHANGED = "The notes changed before you answered. Please try again.";
    const requests = {
      "session.takeover": {
        type: "session.takeover",
        requestId: "request-1",
        transcriptModel: OPENAI_SPEECH,
        qaModel: OPENAI,
        transportMode: "sfu",
      },
      "session.resume": { type: "session.resume" },
      "minutes.refresh": { type: "minutes.refresh" },
      "qa.ask": { type: "qa.ask", id: "qa-1", question: "When is the launch?" },
    };

    const refusedThenReplaced = async (request: object) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const meeting = await running();
      await meeting.host.say({ type: "session.pause" });
      const [refused] = await meeting.host.say(request);
      expect(refused).toMatchObject({ type: "consent.required", notesStartedAt: Date.now() });

      vi.setSystemTime(Date.now() + 60_000);
      await meeting.host.say({ type: "session.stop" });
      await meeting.host.begin("session.start", ["openai"]);
      await meeting.host.say({ type: "session.pause" });
      meeting.room.segments = [
        { text: "These are other notes.", startMs: Date.now(), speakerDisplayName: "Ada" },
      ];
      connectProvider.mockClear();
      const retry = { ...request, agreedCompanies: ["openai"] };
      return { ...meeting, retry, notesStartedAt: refused!.notesStartedAt };
    };

    it.each([
      ["session.takeover", { type: "error", message: CHANGED, requestId: "request-1" }],
      ["session.resume", { type: "error", message: CHANGED }],
      ["minutes.refresh", { type: "error", message: CHANGED }],
      [
        "qa.ask",
        {
          type: "qa.final",
          id: "qa-1",
          question: "When is the launch?",
          answer: "",
          status: "error",
          error: CHANGED,
        },
      ],
    ] as const)("does nothing to them for %s", async (type, answered) => {
      const { room, host, retry, notesStartedAt } = await refusedThenReplaced(requests[type]);

      expect(await host.say({ ...retry, notesStartedAt })).toEqual([answered]);
      expect(room.session.status).toBe("paused");
      expect(connectProvider).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
      expect(answer).not.toHaveBeenCalled();
    });

    it("is taken when it names the notes that run now", async () => {
      const { room, host, retry } = await refusedThenReplaced(requests["session.resume"]);
      await host.say({ ...retry, notesStartedAt: Date.now() });
      expect(room.session.status).toBe("live");
    });

    it("does not start notes in a room whose notes are gone", async () => {
      const { room, host } = await open();
      expect(await host.begin("session.start", ["openai"], { notesStartedAt: 1 })).toEqual([
        { type: "error", message: CHANGED, requestId: "request-1" },
      ]);
      expect(providers).toEqual([]);

      await host.begin("session.start", ["openai"], { notesStartedAt: null });
      expect(room.session.status).toBe("live");
    });
  });

  describe("tell the person whose yes they acted on, and nobody else", () => {
    const accepted = (sent: Sent[]) => sent.filter(({ type }) => type === "consent.accepted");
    const startedAt = (sent: Sent[]) => sent.find(({ session }) => session)!.session!.startedAt;

    it("on a start, before anybody hears that notes are on", async () => {
      const { host, guest } = await open();
      useModels({ ...openAiOnly, minutes: { model: ANTHROPIC } });
      expect(accepted(await host.begin("session.start", ["openai"]))).toEqual([]);

      const started = await host.begin("session.start", ["sarvam", "openai", "anthropic"]);
      expect(accepted(started)).toEqual([
        {
          type: "consent.accepted",
          companies: ["openai", "anthropic"],
          notesStartedAt: startedAt(started),
        },
      ]);
      expect(started[0]!.type).toBe("consent.accepted");
      expect(statuses(guest.heard()).at(-1)).toBe("live");
      expect(accepted(guest.heard())).toEqual([]);
    });

    it("on a takeover, with the companies that get the speech and the text from then on", async () => {
      const { host, guest } = await running();
      useModels({ ...openAiOnly, transcription: { model: SARVAM_SPEECH } });
      const taken = await host.begin("session.takeover", ["sarvam", "openai"]);
      expect(taken[0]).toEqual({
        type: "consent.accepted",
        companies: ["sarvam", "openai"],
        notesStartedAt: startedAt(taken),
      });
      expect(accepted(guest.heard())).toEqual([]);
    });

    it("on a resume of notes that somebody else controls", async () => {
      const { host, guest } = await running();
      await host.say({ type: "session.pause" });
      const resumed = await guest.say({ type: "session.resume", agreedCompanies: ["openai"] });
      expect(resumed.map(({ type }) => type)).toEqual(["consent.accepted", "session.state"]);
      expect(resumed[0]).toMatchObject({ companies: ["openai"], notesStartedAt: startedAt(resumed) });
      expect(accepted(host.heard())).toEqual([]);
    });

    it("also when somebody else resumed them a moment earlier", async () => {
      const { host, guest } = await running();
      await host.say({ type: "session.pause" });
      await host.say({ type: "session.resume", agreedCompanies: ["openai"] });
      expect(await guest.say({ type: "session.resume" })).toEqual([]);
      const resumed = await guest.say({ type: "session.resume", agreedCompanies: ["openai"] });
      expect(resumed).toEqual([expect.objectContaining({ type: "consent.accepted", companies: ["openai"] })]);
    });

    it("but not on a question or a refresh, which send no speech", async () => {
      const { guest } = await running();
      const question = { type: "qa.ask", id: "qa-1", question: "When?", agreedCompanies: ["openai"] };
      expect(accepted(await guest.say(question))).toEqual([]);
      expect(accepted(await guest.say({ type: "minutes.refresh", agreedCompanies: ["openai"] }))).toEqual([]);
    });
  });
});
