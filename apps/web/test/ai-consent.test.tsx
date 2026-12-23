// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyRoomAiState, type RoomAiState } from "@conclave/ai/room";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import { useAiConsent, type ConfirmAiUse } from "../src/app/hooks/useAiConsent";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import {
  configureRoomAiForFeature,
  useRoomAi,
  type RoomAiController,
} from "../src/app/hooks/useRoomAi";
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
let confirmAiUse!: ConfirmAiUse;
let agreed: ConsentCompany[] = [];

function Device({ inMeeting = true }: { inMeeting?: boolean }) {
  const consent = useAiConsent(inMeeting, async () => emptyRoomAiState());
  confirmAiUse = consent.confirmAiUse;
  agreed = consent.agreed.liveNotes;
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
    void confirmAiUse(use, companies, signal).then(answered);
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
    expect([...(sheet()?.querySelectorAll("button") ?? [])].map((button) => button.textContent)).toEqual([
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

  it("asks about the new company when the room changes it while the sheet is open", async () => {
    let companies: ConsentCompany[] = ["openai"];
    const answered = await ask("liveNotes", () => companies);
    companies = ["sarvam", "openai"];
    await press("Start Live Notes");
    expect(answered).not.toHaveBeenCalled();
    expect(sheet()?.textContent).toContain("speech to Sarvam and OpenAI to write");
    await press("Start Live Notes");
    expect(answered).toHaveBeenCalledWith(true);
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

  it("tells the notice what the person agreed to when they last started notes in this meeting", async () => {
    saveAiConsent("liveNotes", ["openai"]);
    await reload();
    expect(agreed).toEqual([]);

    await ask("liveNotes", () => ["sarvam"]);
    await press("Cancel");
    expect(agreed).toEqual([]);
    await ask("liveNotes", () => ["sarvam"]);
    await press("Start Live Notes");
    expect(agreed).toEqual(["sarvam"]);

    await ask("liveNotes", () => ["openai"]);
    expect(sheet()).toBeNull();
    expect(agreed).toEqual(["openai"]);
    await ask("assistant", () => ["anthropic"]);
    await press("Continue");
    expect(agreed).toEqual(["openai"]);

    await open(false);
    await open();
    expect(agreed).toEqual([]);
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
});

describe("a question to Conclave AI in the chat", () => {
  const question = "@Conclave when is the launch?";
  let chat!: ReturnType<typeof useMeetChat>;
  let roomAi!: RoomAiController;
  let answerSettings!: (state: RoomAiState) => void;
  let loseSettings!: () => void;
  const send = vi.fn();
  const socket = {
    connected: true,
    timeout: () => socket,
    on: () => {},
    off: () => {},
    emit: (event: string, ...args: unknown[]) => {
      if (event !== "ai:settings") return void send(event, ...args);
      let isAnswered = false;
      const ack = (error: Error | null, result: unknown) => {
        if (isAnswered) return;
        isAnswered = true;
        (args.at(-1) as (error: Error | null, result: unknown) => void)(error, result);
      };
      answerSettings = (state) => ack(null, { state });
      loseSettings = () => ack(new Error("operation has timed out"), undefined);
    },
  };

  function Meeting({ roomId }: { roomId: string }) {
    roomAi = useRoomAi(socket as unknown as Socket, true, "me", false, roomId);
    const consent = useAiConsent(true, roomAi.whenReady);
    chat = useMeetChat({
      socketRef: { current: socket as unknown as Socket },
      confirmAiUse: consent.confirmAiUse,
    });
    return <AiConsentDialog request={consent.request} answer={consent.answer} />;
  }
  const join = (roomId = "room") => act(async () => root.render(<Meeting roomId={roomId} />));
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

  it("asks about the company that was just saved with a new key", async () => {
    saveAiConsent("assistant", ["openai"]);
    await act(async () => answerSettings(room({ features: { assistant: { model: OPENAI } } })));
    const saved = room({ features: { assistant: { model: ANTHROPIC } } });
    send.mockImplementation((_event, _data, ack) => ack(null, { state: saved }));
    await act(async () => {
      expect(await configureRoomAiForFeature(roomAi, { anthropic: "sk-ant-test" }, ANTHROPIC)).toBeNull();
      void chat.submitAssistantApiKey("", ANTHROPIC);
    });
    expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
  });

  it("sends nothing and says so when the settings never load", async () => {
    vi.useFakeTimers();
    saveAiConsent("assistant", ["openai"]);
    const sent = await say(question);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(sent).toHaveBeenCalledWith(false);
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
    expect(sent).toHaveBeenCalledWith(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("is not sent to the room or the company when the person cancels", async () => {
    await act(async () => answerSettings(room({ assistantModel: ANTHROPIC })));
    const cancelled = await say(question);
    expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
    expect(send).not.toHaveBeenCalled();
    await press("Cancel");
    expect(cancelled).toHaveBeenCalledWith(false);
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
});
