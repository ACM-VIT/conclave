import { describe, expect, it } from "vitest";
import type { TranscriptSpeaker } from "@conclave/meeting-core/transcript-types";
import {
  canCommitPendingAudioForSpeaker,
  isSameTranscriptAudioSpeaker,
} from "../transcript-worker/src/audio-speaker";
import { normalizeSpeaker } from "../transcript-worker/src/utils";

const speaker = (
  userId: string,
  displayName: string,
  source: TranscriptSpeaker["source"] = "remote",
): TranscriptSpeaker => ({
  userId,
  displayName,
  source,
});

describe("the speaker a client names", () => {
  const viewer = { userId: "u1", displayName: "Ada" };

  it.each([
    [undefined, "Ada"],
    ["Grace  Hopper", "Grace Hopper"],
    ["grace@example.com", "Participant"],
    [`${"Grace Hopper ".repeat(11)}grace.hopper@example.com`, "Participant"],
  ])("is written in the notes without an address (%j)", (displayName, written) => {
    expect(normalizeSpeaker({ userId: "u2", displayName }, viewer)).toEqual({
      userId: "u2",
      displayName: written,
      source: "mixed",
    });
  });
});

describe("transcript audio speaker policy", () => {
  it("rejects stale commits after a different speaker became pending", () => {
    const ada = speaker("u1", "Ada");
    const grace = speaker("u2", "Grace");

    expect(canCommitPendingAudioForSpeaker(grace, ada)).toBe(false);
    expect(canCommitPendingAudioForSpeaker(grace, grace)).toBe(true);
  });

  it("keeps speaker identity stable through display name changes", () => {
    expect(
      isSameTranscriptAudioSpeaker(
        speaker("u1", "Ada Lovelace"),
        speaker("u1", "Ada"),
      ),
    ).toBe(true);
  });

  it("treats the same user screen audio and mic audio as separate sources", () => {
    expect(
      isSameTranscriptAudioSpeaker(
        speaker("u1", "Ada", "remote"),
        speaker("u1", "Ada", "screen"),
      ),
    ).toBe(false);
  });
});
