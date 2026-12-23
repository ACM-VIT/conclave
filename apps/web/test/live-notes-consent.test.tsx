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
  const configure = vi.fn();
  const configureFeature = vi.fn();
  const ask = vi.fn();
  let roomAi: RoomAiController;

  const panel = (status: string) =>
    ({
      session: { status, transcriptModel: "saaras:v3", qaModel: "claude-haiku-5-5" },
      globalProviderKeysAvailable: { sarvam: true, anthropic: true },
      canStart: true,
      allSegments: [],
      qaMessages: [],
      minutes: { summary: "", topics: [], decisions: [], actionItems: [], openQuestions: [], followUps: [] },
      start,
      ask,
    }) as unknown as MeetingTranscriptController;

  function Meeting({ status = "idle" }: { status?: string }) {
    const consent = useAiConsent(true);
    return (
      <>
        <TranscriptPanel
          transcript={panel(status)}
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
    ask.mockReset().mockResolvedValue(true);
    configure.mockReset().mockResolvedValue(null);
    configureFeature.mockReset().mockResolvedValue(null);
    roomAi = {
      state: { ...emptyRoomAiState(), assistantModel: "claude-haiku-5-5" },
      ready: true,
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

  it("starts nothing when someone else started the notes while the sheet was open", async () => {
    await act(async () => root.render(<Meeting />));
    await submit();
    await act(async () => root.render(<Meeting status="live" />));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it("asks before the first question about the notes and keeps the question on Cancel", async () => {
    await act(async () => root.render(<Meeting status="live" />));
    await press("ask");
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
});
