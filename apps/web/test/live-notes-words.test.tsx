// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TranscriptPanel from "../src/app/components/TranscriptPanel";
import type { MeetingTranscriptController } from "../src/app/hooks/useMeetingTranscript";
import { createEmptyTranscriptMinutes } from "../src/app/lib/transcript-reducer";
import type { TranscriptSegment } from "../src/app/lib/types";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const spoken = (fields: Partial<TranscriptSegment>) =>
  ({
    itemId: "a",
    speakerUserId: "avery",
    speakerDisplayName: "Avery Lee",
    sequence: 1,
    startMs: 1_000,
    endMs: 2_000,
    updatedAt: 2_000,
    isFinal: true,
    ...fields,
  }) as TranscriptSegment;

const show = (fields: Partial<MeetingTranscriptController>) =>
  act(async () =>
    root.render(
      <TranscriptPanel
        transcript={
          {
            session: { status: "live", transportMode: "sfu", startedAt: 1, transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol" },
            globalProviderKeysAvailable: { openai: true, anthropic: true, sarvam: true },
            captionLanguageDefaults: {},
            allSegments: [],
            qaMessages: [],
            minutes: createEmptyTranscriptMinutes(),
            ...fields,
          } as unknown as MeetingTranscriptController
        }
        confirmAiUse={async () => true}
        onClose={() => {}}
      />,
    ),
  );

it("shows each new word and the final wording of a line that is still being spoken", async () => {
  const before = spoken({ itemId: "b", speakerUserId: "sam", speakerDisplayName: "Sam Rivera", sequence: 0, text: "Morning" });
  await show({ allSegments: [before, spoken({ text: "The deck", isFinal: false })] });
  expect(container.textContent).toContain("The deck");

  await show({ allSegments: [before, spoken({ text: "The deck is red", isFinal: false })] });
  expect(container.textContent).toContain("The deck is red");

  await show({ allSegments: [before, spoken({ text: "The deck is ready." })] });
  expect(container.textContent).toContain("The deck is ready.");
  expect(container.textContent).not.toContain("is red");
  expect(container.textContent).toContain("Morning");
});

it("tells people who cannot start notes what they will get and that the host starts them", async () => {
  await show({
    isViewOnly: true,
    session: { status: "idle", transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol" } as MeetingTranscriptController["session"],
  });
  expect([...container.querySelectorAll("li")].map((row) => row.textContent)).toEqual([
    "TranscriptWho said what, as they speak",
    "MinutesSummary, decisions and action items",
  ]);
  expect(container.textContent).toContain("Waiting for the host to start notes");
  expect(container.querySelector("form")).toBeNull();
});
