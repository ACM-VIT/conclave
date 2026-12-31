// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TranscriptPanel from "../src/app/components/TranscriptPanel";
import type { MeetingTranscriptController } from "../src/app/hooks/useMeetingTranscript";
import type { TranscriptSegment } from "../src/app/lib/types";
import { createEmptyTranscriptMinutes } from "../src/app/lib/transcript-reducer";

const SPEAKERS = ["Ada", "Grace", "Alan"];

let container: HTMLDivElement;
let root: Root;
let drawnLines: number[];

const line = (sequence: number, text: string, isFinal = true): TranscriptSegment => ({
  id: `line-${sequence}`,
  itemId: `line-${sequence}`,
  sequence,
  speakerUserId: SPEAKERS[sequence % 3],
  speakerDisplayName: SPEAKERS[sequence % 3],
  source: "remote",
  get text() {
    drawnLines.push(sequence);
    return text;
  },
  startMs: sequence * 1_000,
  endMs: isFinal ? sequence * 1_000 + 900 : null,
  isFinal,
  updatedAt: sequence * 1_000,
});

const show = (allSegments: TranscriptSegment[]) =>
  act(async () =>
    root.render(
      <TranscriptPanel
        confirmAiUse={async () => true}
        onClose={() => {}}
        transcript={
          {
            session: {
              roomId: "room",
              status: "live",
              controller: null,
              transcriptModel: "gpt-live-transcribe",
              qaModel: "gpt-6.1-sol",
              transportMode: "sfu",
              startedAt: 0,
              updatedAt: 0,
            },
            globalProviderKeysAvailable: { openai: true, anthropic: true, sarvam: true },
            allSegments,
            qaMessages: [],
            minutes: createEmptyTranscriptMinutes(),
          } as unknown as MeetingTranscriptController
        }
      />,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  drawnLines = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("draws only the line that got a new word, and keeps its place when it is final", async () => {
  const earlier = Array.from({ length: 200 }, (_, sequence) => line(sequence, `Line ${sequence}.`));
  await show([...earlier, line(200, "Good", false), line(201, "Thank", false)]);
  const place = () => Array.from(container.querySelectorAll("p")).findIndex((text) => text.textContent?.startsWith("Good"));
  const shownAt = place();
  expect(shownAt).toBeGreaterThanOrEqual(200);

  const other = line(201, "Thank", false);
  await show([...earlier, line(200, "Good", false), other]);
  drawnLines = [];
  await show([...earlier, line(200, "Good morning", false), other]);
  expect(new Set(drawnLines)).toEqual(new Set([200]));
  expect(container.textContent).toContain("Good morning");

  await show([...earlier, line(200, "Good morning everyone."), other]);
  expect(container.textContent).toContain("Good morning everyone.");
  expect(place()).toBe(shownAt);
});
