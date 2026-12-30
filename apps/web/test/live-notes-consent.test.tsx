// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyRoomAiState } from "@conclave/ai/room";
import AiConsentDialog from "../src/app/components/AiConsentDialog";
import TranscriptPanel from "../src/app/components/TranscriptPanel";
import { useAiConsent } from "../src/app/hooks/useAiConsent";
import type { MeetingTranscriptController } from "../src/app/hooks/useMeetingTranscript";
import type { RoomAiController } from "../src/app/hooks/useRoomAi";

let container: HTMLDivElement;
let root: Root;

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
const press = (label: string) => act(async () => button(label)!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("starting live notes", () => {
  const start = vi.fn();
  const takeover = vi.fn();
  const configure = vi.fn();
  const configureFeature = vi.fn();
  const ask = vi.fn();
  let roomAi: RoomAiController;
  let keys: Partial<Record<"openai" | "sarvam" | "anthropic", boolean>>;

  const panel = (status: string, startedAt: number | null) =>
    ({
      session: { status, startedAt, transcriptModel: "saaras:v3", qaModel: "claude-haiku-5-5" },
      globalProviderKeysAvailable: keys,
      supportsCaptionLanguage: true,
      captionLanguageDefaults: {},
      canStart: true,
      canTakeover: true,
      allSegments: [],
      qaMessages: [],
      minutes: { summary: "", topics: [], decisions: [], actionItems: [], openQuestions: [], followUps: [] },
      start,
      takeover,
      ask,
    }) as unknown as MeetingTranscriptController;

  function Meeting({
    status = "idle",
    startedAt = status === "idle" ? null : 1,
  }: {
    status?: string;
    startedAt?: number | null;
  }) {
    const consent = useAiConsent(true, () => roomAi.whenReady());
    return (
      <>
        <TranscriptPanel
          transcript={panel(status, startedAt)}
          roomAi={roomAi}
          confirmAiUse={consent.confirmAiUse}
          onClose={() => {}}
        />
        <AiConsentDialog request={consent.request} answer={consent.answer} />
      </>
    );
  }
  const submit = () =>
    act(async () => container.querySelector("form")!.requestSubmit());

  beforeEach(() => {
    start.mockReset().mockResolvedValue(true);
    takeover.mockReset().mockResolvedValue(true);
    ask.mockReset().mockResolvedValue(true);
    keys = { openai: true, sarvam: true, anthropic: true };
    configure.mockReset().mockResolvedValue(null);
    configureFeature.mockReset().mockResolvedValue(null);
    roomAi = {
      state: { ...emptyRoomAiState(), assistantModel: "claude-haiku-5-5" },
      ready: true,
      whenReady: async () => roomAi.state,
      connected: true,
      currentUserId: "sam",
      isAdmin: false,
      configure,
      configureFeature,
    };
  });

  it("asks a person who is not a host too, and starts nothing on Cancel", async () => {
    await act(async () => root.render(<Meeting />));
    await submit();
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
      "everyone's speech to Sarvam and Anthropic to write captions, notes and minutes",
    );
    await press("Cancel");
    expect(start).not.toHaveBeenCalled();
    expect(configure).not.toHaveBeenCalled();
    expect(configureFeature).not.toHaveBeenCalled();
    expect(button("Start notes")?.disabled).toBe(false);

    await submit();
    await press("Start Live Notes");
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("asks for the company and language in force when the person agrees, and leaves the last word to the server", async () => {
    window.localStorage.setItem("conclave:captions-language", "en");
    const speechBy = (model: string) => ({
      ...roomAi,
      state: { ...roomAi.state, features: { transcription: { model } } },
    });
    roomAi = speechBy("gpt-live-transcribe");
    await act(async () => root.render(<Meeting />));
    await submit();
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("speech to OpenAI and Anthropic");

    roomAi = speechBy("saaras:v3");
    await act(async () => root.render(<Meeting />));
    await press("Start Live Notes");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ transcriptModel: "saaras:v3", language: "en", providerLanguage: "en-IN" }),
    );
    expect(configureFeature).not.toHaveBeenCalled();
  });

  it("starts nothing when the new company needs a key that nobody has given", async () => {
    await act(async () => root.render(<Meeting />));
    await submit();
    keys = { anthropic: true };
    await act(async () => root.render(<Meeting />));
    await press("Start Live Notes");
    expect(start).not.toHaveBeenCalled();
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("starts nothing when someone else started the notes while the sheet was open", async () => {
    await act(async () => root.render(<Meeting />));
    await submit();
    await act(async () => root.render(<Meeting status="live" />));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it("starts no new notes on a yes to pick up notes that ended while the sheet was open", async () => {
    await act(async () => root.render(<Meeting status="takeover_needed" />));
    await submit();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => root.render(<Meeting status="idle" />));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(start).not.toHaveBeenCalled();
    expect(takeover).not.toHaveBeenCalled();
  });

  it("asks before the first question about the notes and keeps the question on Cancel", async () => {
    await act(async () => root.render(<Meeting status="live" />));
    await press("Ask");
    const suggestion = [...container.querySelectorAll("button")].find((candidate) =>
      candidate.textContent?.includes("?"),
    )!;
    await act(async () => suggestion.click());
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("go to Anthropic to write the answer.");
    await press("Cancel");
    expect(ask).not.toHaveBeenCalled();
    await act(async () => suggestion.click());
    await press("Continue");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("asks once when the person taps again while the room's settings are still loading", async () => {
    let load!: () => void;
    const loaded = new Promise<void>((resolve) => {
      load = resolve;
    });
    roomAi = { ...roomAi, whenReady: () => loaded.then(() => roomAi.state) };
    await act(async () => root.render(<Meeting status="live" />));
    const tapQuestion = () =>
      act(async () =>
        [...container.querySelectorAll("button")]
          .find((candidate) => candidate.textContent?.includes("?"))!
          .click(),
      );
    await press("Ask");
    await tapQuestion();
    await tapQuestion();
    await press("Transcript");
    await press("Ask");
    await tapQuestion();
    await act(async () => load());
    await press("Continue");
    expect(ask).toHaveBeenCalledTimes(1);

    await tapQuestion();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("drops a question about notes that other notes replaced while the sheet was open", async () => {
    await act(async () => root.render(<Meeting status="live" />));
    await press("Ask");
    const suggestion = [...container.querySelectorAll("button")].find((candidate) =>
      candidate.textContent?.includes("?"),
    )!;
    await act(async () => suggestion.click());
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => root.render(<Meeting status="live" startedAt={2} />));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });
});
