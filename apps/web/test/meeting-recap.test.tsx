// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyRoomAiState } from "@conclave/ai/room";
import TranscriptPanel from "../src/app/components/TranscriptPanel";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import { useMeetingRecap } from "../src/app/hooks/useMeetingRecap";
import type { MeetingTranscriptController } from "../src/app/hooks/useMeetingTranscript";
import type { RoomAiController } from "../src/app/hooks/useRoomAi";
import { CONCLAVE_ASSISTANT_USER_ID } from "../src/app/lib/conclave-assistant";
import type { ChatMessage } from "../src/app/lib/types";

const { stream } = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock("../src/app/lib/conclave-assistant", async (original) => ({
  ...(await original<typeof import("../src/app/lib/conclave-assistant")>()),
  streamConclaveAssistant: stream,
}));

let container: HTMLDivElement;
let root: Root;
let answerConsent: ((accepted: boolean) => void)[];
const agree = (accepted = true) =>
  act(async () => answerConsent.splice(0).forEach((answer) => answer(accepted)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  answerConsent = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("post recap and end", () => {
  const endRoom = vi.fn();
  const sendMessage = vi.fn();
  let chat: ReturnType<typeof useMeetChat>;
  let recap: ReturnType<typeof useMeetingRecap>;
  let finishRecap: () => void;
  let isAnswerLost: boolean;
  let dropConnection: () => void;
  const socket = {
    connected: true,
    timeout: (limit: number) => ({
      emit: (event: string, data: object, answer: (error: Error | null, result?: unknown) => void) => {
        const timer = setTimeout(() => answer(new Error("operation has timed out")), limit);
        dropConnection = () => {
          clearTimeout(timer);
          answer(new Error("socket has been disconnected"));
        };
        socket.emit(event, data, (result: unknown) => {
          clearTimeout(timer);
          answer(null, result);
        });
      },
    }),
    emit: (event: string, data: { content?: string }, callback: (result: unknown) => void) => {
      if (event === "conclave:authorize") callback({ token: "fixture-token" });
      if (event !== "sendChat") return;
      sendMessage(data.content);
      if (isAnswerLost) return;
      callback({
        success: true,
        message: {
          id: `question-${sendMessage.mock.calls.length}`,
          content: data.content,
          userId: "me",
          displayName: "Me",
          timestamp: Date.now(),
        },
      });
    },
  } as unknown as Socket;

  function Meeting({ roomId = "room", isJoined = true }: { roomId?: string; isJoined?: boolean }) {
    chat = useMeetChat({
      socketRef: { current: socket },
      roomId,
      isInMeeting: isJoined,
      confirmAiUse: (_use, _companies, signal) =>
        new Promise((resolve) =>
          answerConsent.push((accepted) => resolve(accepted && !signal?.aborted)),
        ),
      agreedCompanies: () => ["openai"],
      agreeAfterRefusal: async () => false,
    });
    recap = useMeetingRecap({ ...chat, roomId, isJoined, canPost: true, endRoom });
    return null;
  }
  const press = () => act(async () => void recap.postRecapAndEnd());
  const someoneElseIsAnswered = () =>
    act(async () =>
      chat.setChatMessages((messages) => [
        ...messages,
        {
          id: "answer-to-sam",
          userId: CONCLAVE_ASSISTANT_USER_ID,
          displayName: "Conclave",
          content: "The launch is on Friday",
          timestamp: Date.now(),
          assistantStatus: "done",
        } as ChatMessage,
      ]),
    );

  beforeEach(async () => {
    isAnswerLost = false;
    dropConnection = () => {};
    endRoom.mockReset();
    sendMessage.mockReset();
    stream.mockReset().mockImplementation(
      ({ onAccepted }) =>
        new Promise((resolve) => {
          onAccepted();
          finishRecap = () => resolve({ status: "done", text: "We covered the launch" });
        }),
    );
    await act(async () => root.render(<Meeting />));
    await act(async () => recap.offerRecap());
  });

  it.each([
    ["while the consent sheet is open", true],
    ["while the recap is being written", false],
  ])("does not end the call on somebody else's answer %s", async (_when, isSheetOpen) => {
    await press();
    if (isSheetOpen) await someoneElseIsAnswered();
    await agree();
    if (!isSheetOpen) await someoneElseIsAnswered();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(recap.endStep).toBe("posting");
    expect(endRoom).not.toHaveBeenCalled();

    await act(async () => finishRecap());
    expect(endRoom).toHaveBeenCalledTimes(1);
  });

  it("does not end the call when the person cancels before the recap is sent", async () => {
    await press();
    await act(async () => recap.cancelEnd());
    await agree();
    await act(async () => finishRecap());
    expect(recap.endStep).toBe("idle");
    expect(endRoom).not.toHaveBeenCalled();
  });

  it("sends one recap however often it is pressed", async () => {
    await press();
    await press();
    await agree();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["takes too long", () => vi.advanceTimersByTimeAsync(10_000)],
    ["is lost with the connection", async () => dropConnection()],
  ])("goes back to the question when the server's answer %s, and can be sent again", async (_when, lose) => {
    vi.useFakeTimers();
    isAnswerLost = true;
    await press();
    await agree();
    expect(recap.endStep).toBe("requesting");
    await act(async () => void (await lose()));
    expect(recap.endStep).toBe("confirm");
    expect(endRoom).not.toHaveBeenCalled();
    expect(chat.chatMessages.map(({ content }) => content)).toEqual([
      `This message may not have been sent: "${sendMessage.mock.calls[0][0]}"`,
    ]);

    isAnswerLost = false;
    await act(async () => recap.cancelEnd());
    await act(async () => recap.offerRecap());
    await press();
    await agree();
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(recap.endStep).toBe("posting");
    await act(async () => finishRecap());
    expect(endRoom).toHaveBeenCalledTimes(1);
  });

  describe.each([
    ["goes to another meeting", { roomId: "other-room" }, { roomId: "other-room" }],
    ["leaves and comes back", { isJoined: false }, {}],
  ])("when the person %s", (_what, left, next) => {
    const leave = async () => {
      await act(async () => root.render(<Meeting {...left} />));
      await act(async () => root.render(<Meeting {...next} />));
    };

    it.each([
      ["while the consent sheet is open", false],
      ["while the recap is being written", true],
    ])("never ends that meeting for a recap of the last one, %s", async (_when, isAgreed) => {
      vi.useFakeTimers();
      await press();
      if (isAgreed) await agree();
      await leave();
      expect(recap.endStep).toBe("idle");
      if (isAgreed) await act(async () => finishRecap());
      else await agree();
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(recap.endStep).toBe("idle");
      expect(sendMessage).toHaveBeenCalledTimes(isAgreed ? 1 : 0);
      expect(endRoom).not.toHaveBeenCalled();
    });
  });

  it("goes back to the question when the person does not agree", async () => {
    await press();
    await agree(false);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(recap.endStep).toBe("confirm");
    expect(endRoom).not.toHaveBeenCalled();
  });
});

describe("post recap to chat", () => {
  const postRecap = vi.fn();
  const recapButton = () =>
    [...container.querySelectorAll("button")].find((button) => /recap/i.test(button.textContent ?? ""))!;
  const press = () => act(async () => recapButton().click());

  beforeEach(async () => {
    postRecap.mockReset().mockImplementation(
      () => new Promise((resolve) => answerConsent.push(resolve)),
    );
    const transcript = {
      session: { status: "live", transcriptModel: "saaras:v3", qaModel: "claude-haiku-5-5" },
      supportsCaptionLanguage: true,
      captionLanguageDefaults: {},
      allSegments: [],
      qaMessages: [],
      minutes: {
        summary: "The launch is on Friday",
        topics: [],
        decisions: [],
        actionItems: [],
        openQuestions: [],
        followUps: [],
      },
    } as unknown as MeetingTranscriptController;
    const roomAi = {
      state: emptyRoomAiState(),
      ready: true,
      connected: true,
      currentUserId: "me",
      isAdmin: false,
    } as unknown as RoomAiController;
    await act(async () =>
      root.render(
        <TranscriptPanel
          transcript={transcript}
          roomAi={roomAi}
          confirmAiUse={async () => true}
          initialTab="minutes"
          onPostRecap={postRecap}
          onClose={() => {}}
        />,
      ),
    );
  });

  it("asks once however often it is pressed", async () => {
    await press();
    await press();
    expect(postRecap).toHaveBeenCalledTimes(1);
    expect(recapButton().disabled).toBe(true);
    await agree();
    expect(recapButton().textContent).toBe("Recap posted to chat");
  });

  it("can be pressed again when the person did not agree", async () => {
    await press();
    await agree(false);
    expect(recapButton().disabled).toBe(false);
    await press();
    expect(postRecap).toHaveBeenCalledTimes(2);
  });
});
