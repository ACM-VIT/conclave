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
import {
  CONCLAVE_ASSISTANT_USER_ID,
  ConclaveAssistantApiKeyRequiredError,
} from "../src/app/lib/conclave-assistant";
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
  type Finish = { status: string; text?: string };
  let finishRecap: (result?: Finish) => void;
  let failRecap: (error: Error) => void;
  let hasSettings: boolean;
  let isAnswerLost: boolean;
  let isRecapLost: boolean;
  let isRecapRefused: boolean;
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
    emit: (event: string, data: { content?: string }, callback?: (result: unknown) => void) => {
      if (event === "conclave:authorize") callback?.({ token: "fixture-token" });
      if (event === "conclaveAnswer" && !isRecapLost) callback?.({ success: !isRecapRefused });
      if (event !== "sendChat") return;
      sendMessage(data.content);
      if (isAnswerLost) return;
      callback?.({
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
      confirmAiUse: async (_use, companies, signal) => {
        if (!hasSettings) return false;
        companies(emptyRoomAiState());
        return new Promise((resolve) =>
          answerConsent.push((accepted) => resolve(accepted && !signal?.aborted)),
        );
      },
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
    hasSettings = true;
    isAnswerLost = false;
    isRecapLost = false;
    isRecapRefused = false;
    dropConnection = () => {};
    endRoom.mockReset();
    sendMessage.mockReset();
    stream.mockReset().mockImplementation(
      ({ onRelay }) =>
        new Promise((resolve, reject) => {
          failRecap = reject;
          finishRecap = (result = { status: "done", text: "We covered the launch" }) => {
            if (result.status === "done") onRelay({ content: result.text, done: true });
            resolve(result);
          };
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
    expect(recap.endStep).toBe("posting");
    await act(async () => void (await lose()));
    expect(recap.endStep).toBe("confirm");
    expect(recap.recapOutcome).toBe("failed");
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
    expect(recap.recapOutcome).toBe("declined");
    expect(endRoom).not.toHaveBeenCalled();
  });

  it("goes back to the question when the room's AI settings have not arrived", async () => {
    hasSettings = false;
    await press();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(recap.endStep).toBe("confirm");
    expect(recap.recapOutcome).toBe("failed");
    expect(endRoom).not.toHaveBeenCalled();
  });

  describe("only ends the call when the finished recap is in the chat", () => {
    const missingKey = () => new ConclaveAssistantApiKeyRequiredError("Enter an OpenAI API key.");
    const start = async () => {
      await press();
      await agree();
    };
    const staysOpen = (outcome: string) => {
      expect(endRoom).not.toHaveBeenCalled();
      expect(recap.endStep).toBe("confirm");
      expect(recap.recapOutcome).toBe(outcome);
    };

    it.each<[string, string, () => void | Promise<void>]>([
      ["no usable key", "needs_key", () => failRecap(missingKey())],
      ["an action to approve", "needs_approval", () => finishRecap({ status: "approval_required" })],
      ["an error", "failed", () => failRecap(new Error("Conclave took too long to answer."))],
      ["half an answer", "failed", () => finishRecap({ status: "cut_off", text: "We covered" })],
      ["a recap that the room refused", "failed", () => {
        isRecapRefused = true;
        finishRecap();
      }],
      ["a recap that never reached the room", "failed", async () => {
        isRecapLost = true;
        finishRecap();
        await vi.advanceTimersByTimeAsync(10_000);
      }],
      ["a connection that drops before the recap reaches the room", "failed", async () => {
        isRecapLost = true;
        finishRecap();
        await vi.advanceTimersByTimeAsync(0);
        dropConnection();
      }],
    ])("not after %s, and it can be tried again", async (_what, outcome, happens) => {
      vi.useFakeTimers();
      await start();
      await act(async () => void (await happens()));
      staysOpen(outcome);
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      staysOpen(outcome);

      isRecapLost = false;
      isRecapRefused = false;
      await start();
      expect(recap.recapOutcome).toBeNull();
      expect(sendMessage).toHaveBeenCalledTimes(2);
      await act(async () => finishRecap());
      expect(endRoom).toHaveBeenCalledTimes(1);
      expect(recap.endStep).toBe("idle");
    });

    it("not when the host adds the key in chat, which posts the recap", async () => {
      await start();
      await act(async () => failRecap(missingKey()));
      expect(chat.assistantApiKeyPrompt.visible).toBe(true);
      await act(async () => recap.cancelEnd());
      await act(async () => chat.submitAssistantApiKey("sk-room", "gpt-6.1-sol"));
      await act(async () => finishRecap());
      expect(chat.chatMessages.at(-1)).toMatchObject({
        content: "We covered the launch",
        assistantStatus: "done",
      });
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(endRoom).not.toHaveBeenCalled();
    });

    it("also when that takes long, and says so in the meantime", async () => {
      vi.useFakeTimers();
      await start();
      expect(recap.isRecapSlow).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(30_000));
      expect(recap.isRecapSlow).toBe(true);
      await act(async () => vi.advanceTimersByTimeAsync(300_000));
      expect(recap.endStep).toBe("posting");
      expect(endRoom).not.toHaveBeenCalled();
      await act(async () => finishRecap());
      expect(endRoom).toHaveBeenCalledTimes(1);
    });

    it("not when the host stopped waiting, and once when they wait for it again", async () => {
      await start();
      await act(async () => recap.cancelEnd());
      await act(async () => recap.offerRecap());
      await start();
      expect(sendMessage).toHaveBeenCalledTimes(1);
      await act(async () => finishRecap());
      expect(endRoom).toHaveBeenCalledTimes(1);

      endRoom.mockReset();
      await act(async () => recap.offerRecap());
      await start();
      await act(async () => recap.cancelEnd());
      await act(async () => finishRecap());
      expect(recap.endStep).toBe("idle");
      expect(endRoom).not.toHaveBeenCalled();
    });

    it("not for a recap that was asked for in the last meeting", async () => {
      isAnswerLost = true;
      await start();
      const loseTheOldAnswer = dropConnection;
      await act(async () => root.render(<Meeting roomId="other-room" />));
      isAnswerLost = false;
      await act(async () => recap.offerRecap());
      await start();
      expect(sendMessage).toHaveBeenCalledTimes(2);
      await act(async () => loseTheOldAnswer());
      expect(recap.endStep).toBe("posting");
      await act(async () => finishRecap());
      expect(endRoom).toHaveBeenCalledTimes(1);
    });
  });
});

describe("post recap to chat", () => {
  const postRecap = vi.fn();
  let settle: (outcome: string) => void;
  const ends = (outcome: string) => act(async () => settle(outcome));
  const recapButton = () =>
    [...container.querySelectorAll("button")].find((button) => /recap/i.test(button.textContent ?? ""))!;
  const press = () => act(async () => recapButton().click());

  beforeEach(async () => {
    postRecap.mockReset().mockImplementation(
      () => new Promise((resolve) => {
        settle = resolve;
      }),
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
    expect(recapButton().textContent).toBe("Posting recap");
    await ends("posted");
    expect(recapButton().textContent).toBe("Recap posted to chat");
  });

  it.each([
    ["declined", null],
    ["cancelled", null],
    ["needs_key", "The recap needs an AI key. Add it in chat."],
    ["needs_approval", "Conclave needs your answer in chat."],
    ["failed", "The recap could not be posted."],
  ])("does not say that it is posted when it is %s, and can be pressed again", async (outcome, problem) => {
    await press();
    await ends(outcome);
    expect(container.textContent).not.toContain("Recap posted to chat");
    expect(container.querySelector("[role=alert]")?.textContent ?? null).toBe(problem);
    expect(recapButton().disabled).toBe(false);
    await press();
    expect(postRecap).toHaveBeenCalledTimes(2);
    expect(container.querySelector("[role=alert]")).toBeNull();
  });
});
