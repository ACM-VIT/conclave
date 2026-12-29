// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useVoiceAgentParticipant } from "../src/app/hooks/useVoiceAgentParticipant";
import {
  CONCLAVE_ASSISTANT_USER_ID,
  type AssistantChatMessage,
} from "../src/app/lib/conclave-assistant";
import { channel, sentTo, stubVoiceAssistantCall } from "./support/voice-assistant-call";

vi.mock("socket.io-client", async () => ({ io: (await import("./support/voice-assistant-call")).io }));
vi.mock("mediasoup-client", async () => ({
  Device: (await import("./support/voice-assistant-call")).Device,
}));

const message = (
  id: string,
  content: string,
  extra: Partial<AssistantChatMessage> = {},
): AssistantChatMessage => ({
  id,
  userId: "host",
  displayName: "Hana",
  content,
  timestamp: 1,
  ...extra,
});
const conclave = { userId: CONCLAVE_ASSISTANT_USER_ID, displayName: "Conclave", isAssistant: true };
const chat = [
  message("1", "@Conclave remove sam"),
  message("2", "Removed Sam Rivera.", {
    ...conclave,
    assistantStatus: "done",
    removal: { state: "settled", people: [] },
  }),
  message("3", "Removing Alice Jones", { ...conclave, assistantStatus: "streaming" }),
  message("4", "We ship on Friday.", { ...conclave, assistantStatus: "done" }),
];

afterEach(() => vi.unstubAllGlobals());

it("tells the voice assistant nothing about a private removal", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stubVoiceAssistantCall();

  let agent!: ReturnType<typeof useVoiceAgentParticipant>;
  function Call() {
    agent = useVoiceAgentParticipant({
      agreedCompanies: () => ["openai"],
      roomId: "room",
      isJoined: true,
      isAdmin: true,
      isMuted: true,
      activeSpeakerId: null,
      localUserId: "host",
      localStream: null,
      participants: new Map(),
      recentMessages: chat,
      hostSocketRef: { current: null },
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Call />));
  await act(async () => {
    void agent.start("fixture-key");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () =>
    channel.onmessage!({
      data: JSON.stringify({
        type: "response.function_call_arguments.done",
        call_id: "call",
        name: "get_recent_chat",
        arguments: "{}",
      }),
    }),
  );

  const instructions = sentTo.find(({ company }) => company === "openai")!.body;
  const toolResult = channel.sent.join("");
  for (const told of [instructions, toolResult]) {
    expect(told).toContain("We ship on Friday.");
    expect(told).toContain("@Conclave remove sam");
    expect(told).not.toMatch(/Rivera|Removed|Alice|Removing/);
  }
  await act(async () => root.unmount());
});
