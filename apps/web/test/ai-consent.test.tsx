// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyRoomAiState, type RoomAiState } from "@conclave/ai/room";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import { useAiConsent, type ConfirmAiUse } from "../src/app/hooks/useAiConsent";
import { useMeetChat } from "../src/app/hooks/useMeetChat";
import type { RoomAiController } from "../src/app/hooks/useRoomAi";
import {
  assistantCompanies,
  liveNotesCompanies,
  nextNotesModels,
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

function Device({ inMeeting = true }: { inMeeting?: boolean }) {
  const consent = useAiConsent(inMeeting);
  confirmAiUse = consent.confirmAiUse;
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
  it("is not sent to the room or the company when the person cancels", async () => {
    const emit = vi.fn();
    const socketRef = { current: { emit, connected: true } } as unknown as Parameters<
      typeof useMeetChat
    >[0]["socketRef"];
    const roomAi = { state: room({ assistantModel: ANTHROPIC }) } as RoomAiController;
    let chat!: ReturnType<typeof useMeetChat>;
    function Meeting() {
      const consent = useAiConsent(true);
      chat = useMeetChat({ socketRef, getRoomAi: () => roomAi, confirmAiUse: consent.confirmAiUse });
      return <AiConsentDialog request={consent.request} answer={consent.answer} />;
    }
    await act(async () => root.render(<Meeting />));

    const sent = vi.fn();
    await act(async () => {
      void chat.sendChat("@Conclave when is the launch?").then(sent);
    });
    expect(sheet()?.textContent).toContain("go to Anthropic to write the answer.");
    expect(emit).not.toHaveBeenCalled();
    await press("Cancel");
    expect(sent).toHaveBeenCalledWith(false);
    expect(emit).not.toHaveBeenCalled();

    await act(async () => {
      void chat.sendChat("no question here").then(sent);
    });
    expect(sheet()).toBeNull();
    expect(emit).toHaveBeenCalledTimes(1);

    await act(async () => {
      void chat.sendChat("@Conclave when is the launch?").then(sent);
    });
    await press("Continue");
    expect(emit).toHaveBeenLastCalledWith(
      "sendChat",
      expect.objectContaining({ content: "@Conclave when is the launch?" }),
      expect.any(Function),
    );
  });
});
