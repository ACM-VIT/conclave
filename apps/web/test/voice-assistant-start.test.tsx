// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { isVoiceAssistantSeat } from "@conclave/meeting-core/voice-assistant";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomAiController } from "../src/app/hooks/useRoomAi";
import { useVoiceAgentParticipant } from "../src/app/hooks/useVoiceAgentParticipant";
import { handshake, joinAnswer, published, sentTo, stubVoiceAssistantCall } from "./support/voice-assistant-call";

vi.mock("socket.io-client", async () => ({ io: (await import("./support/voice-assistant-call")).io }));
vi.mock("mediasoup-client", async () => ({
  Device: (await import("./support/voice-assistant-call")).Device,
}));

const roomKey = {
  state: { openai: { source: "deployment" }, features: {} },
  requestAccessToken: async () => "room-token",
} as unknown as RoomAiController;

let root: Root;
let assistant!: ReturnType<typeof useVoiceAgentParticipant>;

function Call({ roomAi, isHost = true }: { roomAi?: RoomAiController; isHost?: boolean }) {
  assistant = useVoiceAgentParticipant({
    roomAi,
    agreedCompanies: () => ["openai"],
    hostSocketRef: { current: null },
    roomId: "room",
    isJoined: true,
    isAdmin: isHost,
    isMuted: true,
    activeSpeakerId: null,
    localUserId: "guest-hana#tab-1",
    localStream: null,
    participants: new Map(),
  });
  return null;
}
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const toOpenAi = () => sentTo.filter(({ company }) => company === "openai");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stubVoiceAssistantCall();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe.each([
  ["the room's key", roomKey, ""],
  ["a personal key", undefined, "sk-fixture"],
])("starting the voice assistant with %s", (_, roomAi, apiKey) => {
  it("shows it in the meeting before OpenAI gets anything", async () => {
    let letIn!: () => void;
    joinAnswer.wait = new Promise((resolve) => void (letIn = resolve));
    await act(async () => root.render(<Call roomAi={roomAi} />));
    await act(async () => void assistant.start(apiKey));
    await settle();
    expect(sentTo.map(({ what }) => what)).toEqual(["/api/sfu/join", "joinRoom"]);
    const { sessionId } = JSON.parse(sentTo[1]!.body);
    expect(isVoiceAssistantSeat(`guest-${sessionId}#${sessionId}`)).toBe(true);
    expect(assistant.seatSession).toBe(sessionId);

    await act(async () => letIn());
    await settle();
    expect(toOpenAi().length).toBeGreaterThan(0);
    expect(assistant.isRunning).toBe(true);
    expect(published).toHaveLength(1);
  });

  it("sends OpenAI nothing when it is stopped while it joins", async () => {
    let letIn!: () => void;
    joinAnswer.wait = new Promise((resolve) => void (letIn = resolve));
    await act(async () => root.render(<Call roomAi={roomAi} />));
    await act(async () => void assistant.start(apiKey));
    await settle();
    await act(async () => assistant.stop());
    await act(async () => letIn());
    await settle();
    expect(sentTo.map(({ what }) => what)).toEqual(["/api/sfu/join", "joinRoom"]);
    expect(toOpenAi()).toEqual([]);
    expect(assistant.isRunning).toBe(false);
  });
});

it("disconnects a stopped assistant when its socket finishes connecting without asking to join", async () => {
  let connected!: () => void;
  handshake.wait = new Promise((resolve) => void (connected = resolve));
  await act(async () => root.render(<Call roomAi={roomKey} />));
  await act(async () => void assistant.start(""));
  await settle();
  expect(handshake.sockets).toHaveLength(1);
  await act(async () => assistant.stop());
  await act(async () => connected());
  await settle();
  expect(sentTo.map(({ what }) => what)).toEqual(["/api/sfu/join"]);
  expect(handshake.sockets[0]?.connected).toBe(false);
  expect(assistant.isRunning).toBe(false);
});

it("leaves the meeting when the person who started it is no longer a host", async () => {
  await act(async () => root.render(<Call roomAi={roomKey} />));
  await act(async () => void assistant.start(""));
  await settle();
  expect(assistant.isRunning).toBe(true);

  await act(async () => root.render(<Call roomAi={roomKey} isHost={false} />));
  expect(assistant.isRunning).toBe(false);
  expect(handshake.sockets.map(({ connected }) => connected)).toEqual([false]);
});

it("tells the server which companies the person agreed to, and keeps the key when it refuses", async () => {
  await act(async () => root.render(<Call roomAi={roomKey} />));
  const answers = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const answer = await answers(url, init);
    return url === "/api/conclave/voice"
      ? Response.json({ code: "ai_consent_required", companies: ["openai"] }, { status: 403 })
      : answer;
  });
  await act(async () => void assistant.start(""));
  await settle();
  const secret = sentTo.find(({ what }) => what === "/api/conclave/voice");
  expect(JSON.parse(secret!.body).agreedCompanies).toEqual(["openai"]);
  expect(assistant.errorCode).toBe("generic");
});

it("shows the voice route's room-key error", async () => {
  await act(async () => root.render(<Call roomAi={roomKey} />));
  const answer = globalThis.fetch;
  const error = "Add an OpenAI key in Room AI settings.";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) =>
    url === "/api/conclave/voice" ? Response.json({ error }, { status: 400 }) : answer(url, init),
  );
  await act(async () => void assistant.start(""));
  await settle();
  expect(assistant.error).toBe(error);
});

it("says that the key is bad when OpenAI refuses it", async () => {
  await act(async () => root.render(<Call />));
  const answers = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const answer = await answers(url, init);
    return url.startsWith("https://api.openai.com/")
      ? Response.json({ error: { message: "Incorrect API key provided." } }, { status: 401 })
      : answer;
  });
  await act(async () => void assistant.start("sk-fixture"));
  await settle();
  expect(assistant.errorCode).toBe("invalid-key");
  expect(assistant.error).toBe("Incorrect API key provided.");
});

it("follows a room that moved to another server", async () => {
  joinAnswer.movedTo = "http://other-sfu.example";
  await act(async () => root.render(<Call roomAi={roomKey} />));
  await act(async () => void assistant.start(""));
  await settle();
  expect(sentTo.filter(({ what }) => what === "joinRoom")).toHaveLength(2);
  expect(assistant.error).toBeNull();
  expect(assistant.isRunning).toBe(true);
});
