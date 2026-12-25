// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useVoiceAgentParticipant } from "../src/app/hooks/useVoiceAgentParticipant";
import {
  CONCLAVE_ASSISTANT_USER_ID,
  type AssistantChatMessage,
} from "../src/app/lib/conclave-assistant";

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
  const node = { connect() {}, disconnect() {}, gain: { value: 1 } };
  const track = { kind: "audio", stop() {}, addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      destination = node;
      createMediaStreamDestination = () => ({
        ...node,
        stream: { getAudioTracks: () => [track], getTracks: () => [track] },
      });
      createMediaStreamSource = () => node;
      createGain = () => node;
      resume = async () => {};
      close = async () => {};
    },
  );
  const channel = {
    readyState: "open",
    sent: [] as string[],
    onmessage: null as null | ((event: { data: string }) => void),
    send(data: string) {
      this.sent.push(data);
    },
    close() {},
  };
  vi.stubGlobal(
    "RTCPeerConnection",
    class {
      createDataChannel = () => channel;
      addTrack() {}
      createOffer = async () => ({ type: "offer", sdp: "" });
      setLocalDescription = async () => {};
      close() {}
    },
  );
  const bodies: string[] = [];
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return bodies.length === 1
      ? Promise.resolve(Response.json({ value: "secret" }))
      : new Promise(() => {});
  });

  let agent!: ReturnType<typeof useVoiceAgentParticipant>;
  function Call() {
    agent = useVoiceAgentParticipant({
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

  const instructions = bodies[0];
  const toolResult = channel.sent.join("");
  for (const told of [instructions, toolResult]) {
    expect(told).toContain("We ship on Friday.");
    expect(told).toContain("@Conclave remove sam");
    expect(told).not.toMatch(/Rivera|Removed|Alice|Removing/);
  }
  await act(async () => root.unmount());
});
