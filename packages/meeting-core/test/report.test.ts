import { describe, expect, it } from "vitest";
import { REPORT_REASONS, reportAckSchema, reportRequestSchema } from "../src/report";

const participant = { kind: "participant", userId: "guest-a#tab-1" };
const message = { kind: "message", messageId: "1766444400000-abc1234" };

describe("reportRequestSchema", () => {
  it("takes a participant and a message for every reason", () => {
    for (const target of [participant, message]) {
      for (const reason of REPORT_REASONS) {
        expect(reportRequestSchema.parse({ target, reason })).toEqual({ target, reason });
      }
    }
  });

  it("trims the details and measures them after the trim", () => {
    const padded = `  ${"x".repeat(1000)}\n`;
    expect(
      reportRequestSchema.parse({ target: participant, reason: "spam", details: padded }).details,
    ).toBe("x".repeat(1000));
    expect(
      reportRequestSchema.safeParse({
        target: participant,
        reason: "spam",
        details: "x".repeat(1001),
      }).success,
    ).toBe(false);
  });

  it("refuses a client's own copy of what it reports", () => {
    expect(
      reportRequestSchema.safeParse({
        target: { ...message, content: "words the author never wrote" },
        reason: "hate",
      }).success,
    ).toBe(false);
    expect(
      reportRequestSchema.safeParse({
        target: participant,
        reason: "hate",
        displayName: "Someone else",
      }).success,
    ).toBe(false);
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["no target", { reason: "hate" }],
    ["an unknown kind", { target: { kind: "room", roomId: "r" }, reason: "hate" }],
    ["an empty seat ID", { target: { kind: "participant", userId: "" }, reason: "hate" }],
    ["a seat ID that is not text", { target: { kind: "participant", userId: 7 }, reason: "hate" }],
    ["a message ID on a participant", { target: { kind: "participant", messageId: "m" }, reason: "hate" }],
    ["an unknown reason", { target: participant, reason: "boring" }],
    ["details that are not text", { target: participant, reason: "other", details: { text: "x" } }],
  ])("refuses %s", (_what, request) => {
    expect(reportRequestSchema.safeParse(request).success).toBe(false);
  });
});

describe("reportAckSchema", () => {
  it("tells a sent report, a refused one and a wait apart from any other answer", () => {
    for (const answer of [
      { ok: true },
      { error: "The report was not sent" },
      { error: "Too many reports", retryAfterMs: 60_000 },
    ]) {
      expect(reportAckSchema.parse(answer)).toEqual(answer);
    }
    for (const answer of [
      { ok: false },
      { ok: true, retryAfterMs: 60_000 },
      { error: "Too many reports", retryAfterMs: -1 },
      { success: true },
      {},
      null,
      undefined,
      "ok",
    ]) {
      expect(reportAckSchema.safeParse(answer).success).toBe(false);
    }
  });
});
