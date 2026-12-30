import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_CONSENT_COMPANIES } from "@conclave/meeting-core/ai-consent";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import { TranscriptRoom } from "../transcript-worker/src/room";
import type {
  LiveTranscriptionConnectOptions,
  LiveTranscriptionSession,
} from "../transcript-worker/src/transcription/types";
import type { Env, Viewer } from "../transcript-worker/src/types";
import { pcmBase64, voicedPcm } from "./transcript-audio-fixtures";

const { connectProvider, lookup } = vi.hoisted(() => ({
  connectProvider: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("../transcript-worker/src/transcription", async (original) => ({
  ...(await original<typeof import("../transcript-worker/src/transcription")>()),
  connectLiveTranscriptionProvider: connectProvider,
}));
vi.mock("@conclave/ai/room-server", async (original) => ({
  ...(await original<typeof import("@conclave/ai/room-server")>()),
  fetchRoomAiEnvironment: lookup,
}));

const OPENAI = "gpt-live-transcribe";
const SARVAM = "saaras:v3";
const SPEECH = pcmBase64(voicedPcm(-26));

type Provider = LiveTranscriptionConnectOptions & LiveTranscriptionSession;
type Sent = { type: string; session?: TranscriptSessionState };
type TestRoom = {
  loaded: Promise<void>;
  viewers: Map<WebSocket, Viewer>;
  startSession: (viewer: Viewer, message: object) => Promise<void>;
  handleMessage: (viewer: Viewer, raw: string) => Promise<void>;
};

const open = async (options: LiveTranscriptionConnectOptions, providers: Provider[]) => {
  const provider = {
    ...options,
    provider: options.transcriptModel === SARVAM ? "sarvam" : "openai",
    appendAudio: vi.fn(),
    commitAudio: vi.fn(),
    clearAudio: vi.fn(),
    finishAudio: vi.fn(),
    close: vi.fn(),
  } as Provider;
  providers.push(provider);
  return provider;
};

async function notes() {
  const providers: Provider[] = [];
  const saved: { session: object }[] = [];
  connectProvider.mockImplementation((options: LiveTranscriptionConnectOptions) => open(options, providers));
  lookup.mockResolvedValue({ OPENAI_API_KEY: "sk-room" });
  const room = new TranscriptRoom(
    {
      storage: {
        get: async () => undefined,
        put: async (_key: string, value: { session: object }) => {
          saved.push(structuredClone(value));
        },
        delete: async () => true,
        setAlarm: async () => {},
      },
      waitUntil: () => undefined,
    } as unknown as DurableObjectState,
    {
      TRANSCRIPT_TOKEN_SECRET: "fixture",
      TRANSCRIPT_TRANSCRIPTION_LANGUAGE: "en",
      TRANSCRIPT_SARVAM_LANGUAGE_CODE: "en-IN",
    } as Env,
  ) as unknown as TestRoom;
  await room.loaded;
  const join = (userId: string) => {
    const sent: Sent[] = [];
    const viewer = {
      id: userId,
      userId,
      displayName: userId,
      socket: { send: (raw: string) => sent.push(JSON.parse(raw)) },
      sfuUrl: "https://sfu.example",
      clientId: "conclave",
      channelId: "room",
      capabilities: { start: true, stop: true, takeover: true },
      rateLimits: {},
    } as unknown as Viewer;
    room.viewers.set(viewer.socket, viewer);
    const told = () => sent.flatMap(({ session }) => (session ? [session] : []));
    return {
      say: (message: object) => room.handleMessage(viewer, JSON.stringify(message)),
      begin: (type: "session.start" | "session.takeover") =>
        room.startSession(viewer, {
          type,
          transcriptModel: OPENAI,
          qaModel: "gpt-6.1-sol",
          transportMode: "sfu",
          agreedCompanies: AI_CONSENT_COMPANIES,
          language: "en",
        }),
      latest: () => told().at(-1),
      hearing: () =>
        told()
          .map(({ status, hearingModel }) => `${status} ${hearingModel}`)
          .filter((state, index, all) => state !== all[index - 1]),
    };
  };
  const host = join("host");
  await host.begin("session.start");
  return { host, join, providers, saved };
}

const moveRoomToSarvam = () =>
  lookup.mockResolvedValue({
    OPENAI_API_KEY: "sk-room",
    SARVAM_API_KEY: "sarvam-room",
    CONCLAVE_AI_SETTINGS: JSON.stringify({ transcription: { model: SARVAM } }),
  });

const holdNextConnection = (providers: Provider[]) => {
  let settle!: { open: () => void; fail: (message: string) => void };
  const held = new Promise<void>((resolve, reject) => {
    settle = { open: resolve, fail: (message) => reject(new Error(message)) };
  });
  connectProvider.mockImplementationOnce(async (options: LiveTranscriptionConnectOptions) => {
    await held;
    return open(options, providers);
  });
  return settle;
};

const flush = () => new Promise((resolve) => setImmediate(resolve));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe("which model hears the meeting now", () => {
  it("is null until the first connection opens", async () => {
    const { host } = await notes();
    expect(host.hearing()).toEqual(["starting null", `starting ${OPENAI}`, `live ${OPENAI}`]);
  });

  it("stays the old model for everyone, also a late joiner, while a takeover connects", async () => {
    const { host, join, providers } = await notes();
    const next = holdNextConnection(providers);
    moveRoomToSarvam();
    const takeover = host.begin("session.takeover");
    await vi.waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(2));

    const guest = join("guest");
    await guest.say({ type: "export.snapshot" });
    await host.say({ type: "audio.chunk", audio: SPEECH });
    await host.say({ type: "audio.commit" });
    expect(providers.map(({ appendAudio }) => vi.mocked(appendAudio).mock.calls.length > 0)).toEqual([true]);
    expect(guest.latest()).toMatchObject({
      status: "starting",
      transcriptModel: SARVAM,
      hearingModel: OPENAI,
    });

    next.open();
    await takeover;
    expect(guest.hearing()).toEqual([`starting ${OPENAI}`, `starting ${SARVAM}`, `live ${SARVAM}`]);
    expect(host.hearing().slice(-3)).toEqual(guest.hearing());
  });

  it("stays the old model while a failed takeover is tried again", async () => {
    vi.useFakeTimers();
    const { host, providers } = await notes();
    const next = holdNextConnection(providers);
    moveRoomToSarvam();
    const takeover = host.begin("session.takeover");
    await vi.waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(2));
    next.fail("Provider returned 503.");
    await vi.advanceTimersByTimeAsync(0);
    expect(host.latest()).toMatchObject({ status: "starting", hearingModel: OPENAI });

    await vi.advanceTimersByTimeAsync(30_000);
    await takeover;
    expect(host.latest()).toMatchObject({ status: "live", hearingModel: SARVAM });
  });

  it("is null once a takeover fails for good", async () => {
    const { host, providers } = await notes();
    const next = holdNextConnection(providers);
    moveRoomToSarvam();
    const takeover = host.begin("session.takeover");
    await vi.waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(2));
    next.fail("Invalid API key (401).");
    await takeover;
    expect(host.hearing().slice(-2)).toEqual([`starting ${OPENAI}`, "takeover_needed null"]);
  });

  it("is null while the old connection has ended to make room for the next", async () => {
    const { host, providers } = await notes();
    let connected!: () => void;
    moveRoomToSarvam();
    await host.begin("session.takeover");
    connectProvider.mockImplementationOnce(async (options: LiveTranscriptionConnectOptions) => {
      options.onSocketBudgetWait?.();
      await new Promise<void>((resolve) => {
        connected = resolve;
      });
      return open(options, providers);
    });
    const takeover = host.begin("session.takeover");
    await vi.waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(3));
    await flush();
    expect(host.latest()).toMatchObject({ status: "starting", hearingModel: null });
    connected();
    await takeover;
    expect(host.latest()).toMatchObject({ status: "live", hearingModel: SARVAM });
  });

  it("is null while a lost connection is opened again", async () => {
    vi.useFakeTimers();
    const { host, providers } = await notes();
    const next = holdNextConnection(providers);
    void providers[0]!.callbacks.onFailure("Provider socket disconnected.");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(host.latest()).toMatchObject({ status: "live", hearingModel: null });
    next.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.latest()).toMatchObject({ status: "live", hearingModel: OPENAI });
  });

  it("is null while notes are paused and after they stop", async () => {
    const { host } = await notes();
    await host.say({ type: "session.pause" });
    expect(host.latest()).toMatchObject({ status: "paused", hearingModel: null });
    await host.say({ type: "session.resume", agreedCompanies: AI_CONSENT_COMPANIES });
    expect(host.latest()).toMatchObject({ status: "live", hearingModel: OPENAI });
    await host.say({ type: "session.stop" });
    expect(host.latest()).toMatchObject({ status: "idle", hearingModel: null });
  });

  it("is not saved, because a restarted worker has no connection", async () => {
    const { saved } = await notes();
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.every(({ session }) => !("hearingModel" in session))).toBe(true);
  });
});
