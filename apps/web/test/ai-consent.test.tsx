// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyRoomAiState, type RoomAiState } from "@conclave/ai/room";
import { AI_CONSENT_REQUIRED } from "@conclave/meeting-core/ai-consent";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import { useAiConsent, type AiConsentController } from "../src/app/hooks/useAiConsent";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import { useRoomAi, type RoomAiController } from "../src/app/hooks/useRoomAi";
import {
  assistantCompanies,
  liveNotesCompanies,
  nextNotesModels,
  saveAiConsent,
  type ConsentCompany,
} from "../src/app/lib/ai-consent";

const SARVAM = "saaras:v3";
const OPENAI_SPEECH = "gpt-live-transcribe";
const OPENAI = "gpt-6.1-sol";
const ANTHROPIC = "claude-haiku-5-5";

const room = (patch: Partial<RoomAiState>): RoomAiState => ({ ...emptyRoomAiState(), ...patch });

let container: HTMLDivElement;
let root: Root;
let consent!: AiConsentController;

function Device({ inMeeting = true }: { inMeeting?: boolean }) {
  consent = useAiConsent(inMeeting, async () => emptyRoomAiState());
  return <AiConsentDialog request={consent.request} answer={consent.answer} />;
}

const open = async (inMeeting = true) => {
  await act(async () => root.render(<Device inMeeting={inMeeting} />));
};
const reload = async () => {
  await act(async () => root.unmount());
  root = createRoot(container);
  await open();
};
const sheet = () => container.querySelector('[role="dialog"]');
const press = (label: string) =>
  act(async () => {
    const button = [...(sheet()?.querySelectorAll("button") ?? [])].find(
      (candidate) => candidate.textContent === label,
    );
    if (!button) throw new Error(`No button ${label}`);
    button.click();
  });
const ask = async (use: "liveNotes" | "assistant", companies: () => ConsentCompany[], signal?: AbortSignal) => {
  const answered = vi.fn();
  await act(async () => {
    void consent.confirmAiUse(use, companies, signal).then(answered);
  });
  return answered;
};
const refuse = async (
  use: "liveNotes" | "minutes" | "assistant",
  companies: ConsentCompany[],
  sentCompanies = consent.agreedCompanies(use),
) => {
  const answered = vi.fn();
  await act(async () => {
    void consent
      .agreeAfterRefusal(use, { code: AI_CONSENT_REQUIRED, companies }, sentCompanies)
      .then(answered, (error: Error) => answered(error.message));
  });
  return answered;
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await open();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("focuses the replacement consent question and returns focus to the opener when it closes", async () => {
  const opener = document.createElement("button");
  container.prepend(opener);
  opener.focus();
  const first = vi.fn();
  await act(async () => void consent.askAiUse("liveNotes", ["openai"]).then(first));
  sheet()!.querySelector("button")!.focus();
  expect(document.activeElement).not.toBe(sheet());

  await act(async () => void consent.askAiUse("gameQuestions", ["cloudflare"]));
  expect(first).toHaveBeenCalledWith(null);
  expect(sheet()?.textContent).toContain("Write questions with AI?");
  expect(document.activeElement).toBe(sheet());
  await press("Cancel");
  expect(document.activeElement).toBe(opener);
});

describe("which companies get a meeting's speech and text", () => {
  it.each([
    ["one company does it all", OPENAI_SPEECH, OPENAI, {}, ["openai"]],
    ["speech and text go to different companies", SARVAM, ANTHROPIC, {}, ["sarvam", "anthropic"]],
    [
      "minutes and questions have their own models",
      SARVAM,
      OPENAI,
      { features: { minutes: { model: ANTHROPIC }, questions: { model: OPENAI } } },
      ["sarvam", "anthropic", "openai"],
    ],
    [
      "minutes follow the room's model once questions have their own",
      OPENAI_SPEECH,
      OPENAI,
      { assistantModel: ANTHROPIC, features: { questions: { model: OPENAI } } },
      ["openai", "anthropic"],
    ],
    [
      "notes and questions are off",
      SARVAM,
      ANTHROPIC,
      { features: { minutes: { enabled: false }, questions: { enabled: false } } },
      ["sarvam"],
    ],
  ])("%s", (_, transcriptModel, qaModel, patch, companies) => {
    expect(liveNotesCompanies({ transcriptModel, qaModel }, room(patch))).toEqual(companies);
  });

  it("uses the room's next models, not the last session's, when notes resume", () => {
    const state = room({ features: { transcription: { model: SARVAM }, questions: { model: ANTHROPIC } } });
    expect(
      liveNotesCompanies(nextNotesModels({ transcriptModel: OPENAI_SPEECH, qaModel: OPENAI }, state), {
        ...state,
        assistantModel: ANTHROPIC,
      }),
    ).toEqual(["sarvam", "anthropic"]);
  });

  it("names the assistant's company from the room setting, then the person's choice, then the room default", () => {
    const setting = room({ assistantModel: OPENAI, features: { assistant: { model: ANTHROPIC } } });
    expect(assistantCompanies(setting, OPENAI)).toEqual(["anthropic"]);
    expect(assistantCompanies(room({ assistantModel: OPENAI }), ANTHROPIC)).toEqual(["anthropic"]);
    expect(assistantCompanies(room({ assistantModel: ANTHROPIC }))).toEqual(["anthropic"]);
    expect(assistantCompanies(undefined)).toEqual(["openai"]);
  });
});

describe("asking before speech or text goes to a company", () => {
  it("asks once on a device for live notes and remembers the answer", async () => {
    const first = await ask("liveNotes", () => ["sarvam", "anthropic"]);
    expect(sheet()?.textContent).toContain(
      "Live notes send everyone's speech to Sarvam and Anthropic to write captions, notes and minutes. Everyone in the meeting is told.",
    );
    expect(
      [...(sheet()?.querySelectorAll("button") ?? [])].map((button) => button.textContent || button.getAttribute("aria-label")),
    ).toEqual([
      "Close",
      "Cancel",
      "Start Live Notes",
    ]);
    expect(first).not.toHaveBeenCalled();
    await press("Start Live Notes");
    expect(first).toHaveBeenCalledWith(true);

    await reload();
    const second = await ask("liveNotes", () => ["sarvam", "anthropic"]);
    expect(sheet()).toBeNull();
    expect(second).toHaveBeenCalledWith(true);
  });

  it("asks again when a company was not accepted before, and keeps the earlier answer", async () => {
    await ask("liveNotes", () => ["sarvam", "anthropic"]);
    await press("Start Live Notes");
    await reload();

    await ask("liveNotes", () => ["openai"]);
    expect(sheet()?.textContent).toContain("speech to OpenAI to write");
    await press("Start Live Notes");

    const both = await ask("liveNotes", () => ["sarvam", "openai", "anthropic"]);
    expect(sheet()).toBeNull();
    expect(both).toHaveBeenCalledWith(true);
  });

  it("does not remember a Cancel or a closed sheet", async () => {
    const cancelled = await ask("liveNotes", () => ["openai"]);
    await press("Cancel");
    expect(cancelled).toHaveBeenCalledWith(false);

    const closed = await ask("liveNotes", () => ["openai"]);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(closed).toHaveBeenCalledWith(false);

    const crossed = await ask("liveNotes", () => ["openai"]);
    await act(async () => sheet()?.querySelector<HTMLElement>("button[aria-label=Close]")?.click());
    expect(crossed).toHaveBeenCalledWith(false);

    await ask("liveNotes", () => ["openai"]);
    expect(sheet()).not.toBeNull();
  });

  it("keeps the answers for live notes and for questions apart", async () => {
    await ask("liveNotes", () => ["openai"]);
    await press("Start Live Notes");

    const question = await ask("assistant", () => ["openai"]);
    expect(sheet()?.textContent).toContain(
      "Your question, the chat and the live notes go to OpenAI to write the answer.",
    );
    await press("Continue");
    expect(question).toHaveBeenCalledWith(true);
  });

  it("asks again when the server names a company the person did not agree to", async () => {
    await ask("liveNotes", () => ["openai"]);
    await press("Start Live Notes");
    expect(consent.agreedCompanies("liveNotes")).toEqual(["openai"]);

    const cancelled = await refuse("liveNotes", ["sarvam", "openai"]);
    expect(sheet()?.textContent).toContain("speech to Sarvam and OpenAI to write");
    await press("Cancel");
    expect(cancelled).toHaveBeenCalledWith(false);
    expect(consent.agreedCompanies("liveNotes")).toEqual(["openai"]);

    const accepted = await refuse("liveNotes", ["sarvam", "openai"]);
    await press("Start Live Notes");
    expect(accepted).toHaveBeenCalledWith(true);
    expect(consent.agreedCompanies("liveNotes")).toEqual(["openai", "sarvam"]);
  });

  it("stops when the server refuses a company that was on the list it got", async () => {
    const answered = await refuse("assistant", ["openai"], ["openai"]);
    expect(sheet()).toBeNull();
    expect(answered).toHaveBeenCalledWith(
      "Conclave AI could not check what you agreed to. Please try again.",
    );
  });

  it("asks once for two requests that wait for the same company", async () => {
    const first = await refuse("assistant", ["anthropic"]);
    const second = await refuse("assistant", ["anthropic"]);
    expect(first).not.toHaveBeenCalled();
    await press("Continue");
    expect(first).toHaveBeenCalledWith(true);
    expect(second).toHaveBeenCalledWith(true);
    expect(sheet()).toBeNull();
  });

  it("takes a yes to live notes for the minutes, and not the other way round", async () => {
    await refuse("minutes", ["anthropic"]);
    expect(sheet()?.textContent).toContain("The live notes go to Anthropic to write the minutes.");
    await press("Continue");
    expect(consent.agreedCompanies("minutes")).toEqual(["anthropic"]);
    expect(consent.agreedCompanies("liveNotes")).toEqual([]);

    await ask("liveNotes", () => ["sarvam", "openai"]);
    await press("Start Live Notes");
    expect(consent.agreedCompanies("minutes")).toEqual(["sarvam", "openai", "anthropic"]);
  });

  it("asks once per visit when the device cannot store the answer", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await ask("liveNotes", () => ["openai"]);
    await press("Start Live Notes");
    const again = await ask("liveNotes", () => ["openai"]);
    expect(sheet()).toBeNull();
    expect(again).toHaveBeenCalledWith(true);
  });

  it("closes the sheet as a Cancel when the person leaves or the notes no longer need it", async () => {
    const leaving = await ask("liveNotes", () => ["openai"]);
    await open(false);
    expect(leaving).toHaveBeenCalledWith(false);
    expect(sheet()).toBeNull();

    await open();
    const unmount = new AbortController();
    const abandoned = await ask("liveNotes", () => ["openai"], unmount.signal);
    await act(async () => unmount.abort());
    expect(abandoned).toHaveBeenCalledWith(false);
    expect(sheet()).toBeNull();
  });

  it.each([
    ["first", [false, true]],
    ["second", [true, false]],
  ])("keeps one sheet for two requests and gives no yes to the %s once it is dropped", async (which, answers) => {
    const requests = [new AbortController(), new AbortController()] as const;
    const first = await ask("assistant", () => ["openai"], requests[0].signal);
    const second = await ask("assistant", () => ["openai"], requests[1].signal);
    await act(async () => requests[which === "first" ? 0 : 1].abort());
    expect(sheet()).not.toBeNull();
    await press("Continue");
    expect(first).toHaveBeenCalledWith(answers[0]);
    expect(second).toHaveBeenCalledWith(answers[1]);
  });
});

describe("a question to Conclave AI in the chat", () => {
  const question = "@Conclave when is the launch?";
  let chat!: ReturnType<typeof useMeetChat>;
  let roomAi!: RoomAiController;
  let answerSettings!: (state: RoomAiState) => void;
  let loseSettings!: () => void;
  const send = vi.fn();
  type Answer = (error: Error | null, result?: unknown) => void;
  const waitForSettings = (answer: Answer) => {
    let isAnswered = false;
    const once: Answer = (error, result) => {
      if (isAnswered) return;
      isAnswered = true;
      answer(error, result);
    };
    answerSettings = (state) => once(null, { state });
    loseSettings = () => once(new Error("operation has timed out"));
  };
  const socket = {
    connected: true,
    on: () => {},
    off: () => {},
    emit: (event: string, payload: unknown, answer: (result: unknown) => void) =>
      void send(event, payload, answer),
    timeout: () => ({
      emit: (event: string, ...args: unknown[]) => {
        const answer = args.at(-1) as Answer;
        if (event === "ai:settings") waitForSettings(answer);
        else send(event, args[0], (result: unknown) => answer(null, result));
      },
    }),
  };

  function Meeting({ roomId, isInMeeting }: { roomId: string; isInMeeting: boolean }) {
    roomAi = useRoomAi(socket as unknown as Socket, true, "me", false, roomId);
    consent = useAiConsent(true, roomAi.whenReady);
    chat = useMeetChat({
      socketRef: { current: socket as unknown as Socket },
      roomId,
      isInMeeting,
      ...consent,
    });
    return <AiConsentDialog request={consent.request} answer={consent.answer} />;
  }
  const join = (roomId = "room", isInMeeting = true) =>
    act(async () => root.render(<Meeting roomId={roomId} isInMeeting={isInMeeting} />));
  const say = async (content: string) => {
    const sent = vi.fn();
    await act(async () => {
      void chat.sendChat(content).then(sent);
    });
    return sent;
  };

  beforeEach(async () => {
    send.mockReset();
    await join();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for the room's AI settings before it picks the company to name", async () => {
    saveAiConsent("assistant", ["openai"]);
    const sent = await say(question);
    expect(send).not.toHaveBeenCalled();
    expect(sheet()).toBeNull();

    await act(async () => answerSettings(room({ assistantModel: ANTHROPIC })));
    expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
    expect(send).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
  });

  it("asks the SFU again when the settings reply is lost", async () => {
    saveAiConsent("assistant", ["openai"]);
    await say(question);
    await act(async () => loseSettings());
    await act(async () => answerSettings(room({ assistantModel: ANTHROPIC })));
    expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
  });

  it("sends nothing and says so when the settings never load", async () => {
    vi.useFakeTimers();
    saveAiConsent("assistant", ["openai"]);
    await say(question);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(chat.chatInput).toBe(question);
    expect(send).not.toHaveBeenCalled();
    expect(chat.chatMessages.map(({ content }) => content)).toEqual([
      "Conclave AI hasn't loaded yet. Try again.",
    ]);
  });

  it("does not carry a waiting question into another meeting", async () => {
    saveAiConsent("assistant", ["openai"]);
    const sent = await say(question);
    await join("another-room");
    await act(async () => answerSettings(room({ assistantModel: OPENAI })));
    expect(sent).toHaveBeenCalled();
    expect(chat.chatInput).toBe("");
    expect(send).not.toHaveBeenCalled();
    expect(chat.chatMessages).toEqual([]);
  });

  it("goes nowhere when the person leaves with the sheet open, not into the next meeting's chat either", async () => {
    await act(async () => answerSettings(room({ assistantModel: ANTHROPIC })));
    const sent = await say(question);
    expect(sheet()).not.toBeNull();
    await join("room", false);
    expect(sheet()).toBeNull();
    expect(sent).toHaveBeenCalled();
    expect(chat.chatInput).toBe("");
    expect(send).not.toHaveBeenCalled();
  });

  it("does not replace what the person typed meanwhile", async () => {
    await act(async () => answerSettings(room({ assistantModel: ANTHROPIC })));
    await say(question);
    await act(async () => chat.setChatInput("something else"));
    await press("Cancel");
    expect(chat.chatInput).toBe("something else");
  });

  it("is not sent to the room or the company when the person cancels", async () => {
    await act(async () => answerSettings(room({ assistantModel: ANTHROPIC })));
    await say(question);
    expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
    expect(send).not.toHaveBeenCalled();
    await press("Cancel");
    expect(chat.chatInput).toBe(question);
    expect(send).not.toHaveBeenCalled();

    await say("no question here");
    expect(sheet()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);

    await say(question);
    await press("Continue");
    expect(send).toHaveBeenLastCalledWith(
      "sendChat",
      expect.objectContaining({ content: question }),
      expect.any(Function),
    );
  });

  describe("that the server refuses", () => {
    const fetcher = vi.fn();
    const refusal = (...companies: ConsentCompany[]) => () =>
      Promise.resolve(Response.json({ code: AI_CONSENT_REQUIRED, companies }, { status: 403 }));
    const answered = () =>
      Promise.resolve(
        new Response('data: {"type":"delta","delta":"On Friday"}\n\ndata: {"type":"done"}\n\n', {
          headers: { "content-type": "text/event-stream" },
        }),
      );
    const sentLists = () =>
      fetcher.mock.calls.map(([, init]) => JSON.parse(init.body).agreedCompanies);
    const contents = () => chat.chatMessages.map(({ content }) => content);

    beforeEach(async () => {
      fetcher.mockReset();
      vi.stubGlobal("fetch", fetcher);
      send.mockImplementation((event, data, answer) => {
        if (event === "conclave:authorize") answer({ token: "fixture-token" });
        if (event === "sendChat") {
          answer({
            success: true,
            message: {
              id: "question",
              content: data.content,
              userId: "me",
              displayName: "Me",
              timestamp: Date.now(),
            },
          });
        }
      });
      saveAiConsent("assistant", ["openai"]);
      await act(async () => answerSettings(room({ assistantModel: OPENAI })));
    });

    it("asks about the company the server names and sends the question again after a yes", async () => {
      fetcher.mockImplementationOnce(refusal("anthropic")).mockImplementationOnce(answered);
      await say(question);
      expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
      expect(sentLists()).toEqual([["openai"]]);

      await press("Continue");
      expect(sentLists()).toEqual([["openai"], ["openai", "anthropic"]]);
      expect(send.mock.calls.filter(([event]) => event === "sendChat")).toHaveLength(1);
      expect(contents()).toEqual([question, "On Friday"]);
    });

    it("keeps the question and drops the answer when the person says no", async () => {
      fetcher.mockImplementation(refusal("anthropic"));
      await say(question);
      await press("Cancel");
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(contents()).toEqual([question]);
    });

    it("says that it failed, without another question, when a yes changes nothing", async () => {
      fetcher.mockImplementation(refusal("anthropic"));
      await say(question);
      await press("Continue");
      expect(sheet()).toBeNull();
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(contents()).toEqual([
        question,
        "Conclave AI could not check what you agreed to. Please try again.",
      ]);
    });

    it("asks about the company of a key that was just saved", async () => {
      fetcher
        .mockImplementationOnce(() =>
          Promise.resolve(Response.json({ model: OPENAI, error: "Add a key." }, { status: 428 })),
        )
        .mockImplementationOnce(refusal("anthropic"))
        .mockImplementationOnce(answered);
      await say(question);
      expect(chat.assistantApiKeyPrompt.visible).toBe(true);
      await act(async () => chat.submitAssistantApiKey("sk-ant-test", ANTHROPIC));
      expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
      await press("Continue");
      expect(sentLists()).toEqual([["openai"], ["openai"], ["openai", "anthropic"]]);
      expect(contents()).toEqual([question, "On Friday"]);
    });

    describe.each([
      ["goes to another meeting", () => join("another-room")],
      ["leaves", () => join("room", false)],
    ])("when the person %s", (_what, leave) => {
      const events = () => send.mock.calls.map(([event]) => event);

      it("closes the sheet and sends nothing more", async () => {
        fetcher.mockImplementation(refusal("anthropic"));
        await say(question);
        expect(sheet()).not.toBeNull();
        await leave();
        expect(sheet()).toBeNull();
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(contents()).toEqual([question]);
      });

      it("drops an answer that was still being written", async () => {
        fetcher.mockImplementation(
          (_url, { signal }) =>
            new Promise((_resolve, reject) =>
              signal.addEventListener("abort", () => reject(signal.reason)),
            ),
        );
        await say(question);
        expect(contents()).toEqual([question, ""]);
        await leave();
        expect(contents()).toEqual([question]);
      });

      it("asks nothing when the refusal arrives after that", async () => {
        let refuse!: (response: Response) => void;
        fetcher.mockImplementation(() => new Promise((resolve) => (refuse = resolve)));
        await say(question);
        await leave();
        await act(async () => refuse(await refusal("anthropic")()));
        expect(sheet()).toBeNull();
        expect(fetcher).toHaveBeenCalledTimes(1);
      });

      it("asks for no answer when the message is only accepted after that", async () => {
        let accept!: () => void;
        const answerNow = send.getMockImplementation()!;
        send.mockImplementation((...call) => (accept = () => answerNow(...call)));
        await say(question);
        await leave();
        await act(async () => accept());
        expect(events()).toEqual(["sendChat"]);
        expect(fetcher).not.toHaveBeenCalled();
      });

      it("forgets the question that waited for a key", async () => {
        fetcher.mockImplementation(() =>
          Promise.resolve(Response.json({ model: OPENAI, error: "Add a key." }, { status: 428 })),
        );
        await say(question);
        expect(chat.assistantApiKeyPrompt.visible).toBe(true);
        await leave();
        expect(chat.assistantApiKeyPrompt.visible).toBe(false);
        await act(async () => chat.submitAssistantApiKey("sk-test", OPENAI));
        expect(fetcher).toHaveBeenCalledTimes(1);
      });
    });
  });
});
