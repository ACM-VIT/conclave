// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, expect, it, vi } from "vitest";
import ConclaveMessage from "../src/app/components/ConclaveMessage";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import {
  CONCLAVE_ASSISTANT_USER_ID,
  type AssistantChatMessage,
} from "../src/app/lib/conclave-assistant";

const { stream } = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock("../src/app/lib/conclave-assistant", async (original) => ({
  ...(await original<typeof import("../src/app/lib/conclave-assistant")>()),
  streamConclaveAssistant: stream,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ["the room has can be reported and is sent along", true, true, true],
  ["the server refused cannot", true, false, false],
  ["that ended early cannot", false, true, false],
])("an answer %s", async (_name, isComplete, isAccepted, isInRoom) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stream.mockImplementation(async ({ onRelay }: { onRelay: (packet: { done: boolean }) => void }) => {
    if (isComplete) onRelay({ done: true });
    return { status: "done", text: "Friday at noon" };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  let chat!: ReturnType<typeof useMeetChat>;
  let questions = 0;
  const socketRef = {
    current: {
      emit: (_event: string, _data: object, answer: (result: unknown) => void) =>
        answer({ token: "fixture-token" }),
      timeout: () => ({
        emit: (
          event: string,
          data: { content: string },
          answer: (error: null, result: unknown) => void,
        ) => {
          if (event === "conclaveAnswer") return answer(null, { success: isAccepted });
          questions += 1;
          answer(null, {
            success: true,
            message: {
              id: `question-${questions}`,
              content: data.content,
              userId: "me",
              displayName: "Me",
              timestamp: questions,
            },
          });
        },
      }),
    } as unknown as Socket,
  };
  function Call() {
    chat = useMeetChat({
      socketRef,
      roomId: "room",
      isInMeeting: true,
      confirmAiUse: async () => true,
      agreedCompanies: () => ["openai"],
      agreeAfterRefusal: async () => false,
    });
    return chat.chatMessages
      .filter((message) => message.userId === CONCLAVE_ASSISTANT_USER_ID)
      .map((message) => (
        <ConclaveMessage
          key={message.id}
          message={message as AssistantChatMessage}
          isNew={false}
          onReport={() => {}}
        />
      ));
  }
  try {
    await act(async () => root.render(<Call />));
    await act(async () => chat.sendChat("@Conclave when is the launch?"));
    expect(container.textContent).toContain("Friday at noon");
    expect(container.querySelectorAll('[aria-label="Report"]')).toHaveLength(isInRoom ? 1 : 0);

    await act(async () => chat.sendChat("@Conclave and where?"));
    const { history } = stream.mock.calls[1]?.[0] as { history: { content: string }[] };
    expect(history.some(({ content }) => content === "Friday at noon")).toBe(isInRoom);
  } finally {
    await act(async () => root.unmount());
  }
});
