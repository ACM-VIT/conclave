// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, expect, it, vi } from "vitest";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import type { ChatMessage } from "../src/app/lib/types";

const { stream } = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock("../src/app/lib/conclave-assistant", async (original) => ({
  ...(await original<typeof import("../src/app/lib/conclave-assistant")>()),
  streamConclaveAssistant: stream,
}));

const said = (id: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  content,
  userId: "sam",
  displayName: "Sam",
  timestamp: 0,
  ...extra,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("sends the public chat with a question to Conclave AI and never a private message", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stream.mockResolvedValue({ status: "done", text: "Replied" });
  const root = createRoot(document.createElement("div"));
  let chat!: ReturnType<typeof useMeetChat>;
  const socketRef = {
    current: {
      emit: (_event: string, _data: object, callback: (result: unknown) => void) =>
        callback({ token: "fixture-token" }),
      timeout: () => ({
        emit: (
          _event: string,
          data: { content: string },
          callback: (error: null, result: unknown) => void,
        ) => {
          if (data.content.startsWith("/dm")) return;
          const message = said("question", data.content, { userId: "me", displayName: "Me" });
          callback(null, { success: true, message });
        },
      }),
    } as unknown as Socket,
  };
  function Harness() {
    chat = useMeetChat({ socketRef, roomId: "room", isInMeeting: true, confirmAiUse: async () => true, agreedCompanies: () => ["openai"], agreeAfterRefusal: async () => false });
    return null;
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () =>
      chat.setChatMessages([
        said("m1", "The launch is on Friday"),
        said("m2", "received in private", { isDirect: true, dmTargetUserId: "me" }),
        said("m3", "sent in private", { userId: "me", isDirect: true, dmTargetUserId: "sam" }),
      ]),
    );
    await act(async () => chat.sendChat("/dm sam not confirmed yet"));
    await act(async () => chat.sendChat("@Conclave when is the launch?"));

    expect(stream).toHaveBeenCalledTimes(1);
    const { history } = stream.mock.calls[0]?.[0] as { history: { content: string }[] };
    expect(history.map((entry) => entry.content)).toContain("The launch is on Friday");
    expect(JSON.stringify(history)).not.toMatch(/private|not confirmed yet/);
  } finally {
    await act(async () => root.unmount());
  }
});
