import { describe, expect, it } from "vitest";
import {
  AI_CONSENT_COMPANIES,
  aiConsentRefusal,
  aiConsentRefusalSchema,
  notesConsentAcceptedSchema,
  notesConsentRefusalSchema,
} from "../src/ai-consent";

describe("aiConsentRefusal", () => {
  it("lets a request through when every company it uses was agreed to", () => {
    expect(aiConsentRefusal(["sarvam", "anthropic"], ["anthropic", "openai", "sarvam"])).toBeNull();
    expect(aiConsentRefusal([], undefined)).toBeNull();
  });

  it("names every company in use, once, when one of them is missing", () => {
    expect(aiConsentRefusal(["sarvam", "anthropic", "sarvam"], ["sarvam"])).toEqual({
      code: "ai_consent_required",
      companies: ["sarvam", "anthropic"],
    });
  });

  it.each([
    ["no list", undefined],
    ["null", null],
    ["an empty list", []],
    ["a name instead of a list", "openai"],
    ["a yes to everything", true],
    ["a list that names a company nobody can agree to", ["openai", "cloudflare"]],
    ["a list longer than there are companies", [...AI_CONSENT_COMPANIES, "openai"]],
  ])("counts %s as agreed to nothing", (_what, agreedCompanies) => {
    expect(aiConsentRefusal(["openai"], agreedCompanies)?.companies).toEqual(["openai"]);
  });
});

describe("the refusal on the wire", () => {
  const refusal = aiConsentRefusal(["anthropic"], [])!;

  it("is one shape for the assistant and for live notes", () => {
    expect(aiConsentRefusalSchema.parse(refusal)).toEqual(refusal);
    const message = {
      ...refusal,
      type: "consent.required",
      request: "qa.ask",
      requestId: "qa-1",
      notesStartedAt: 1_766_444_400_000,
    };
    expect(notesConsentRefusalSchema.parse(message)).toEqual(message);
    expect(aiConsentRefusalSchema.parse(message)).toEqual(refusal);
  });

  it("names the notes it is about, or that there were none", () => {
    const message = { ...refusal, type: "consent.required", request: "session.start" };
    expect(notesConsentRefusalSchema.parse({ ...message, notesStartedAt: null }).notesStartedAt).toBeNull();
    expect(notesConsentRefusalSchema.safeParse(message).success).toBe(false);
  });

  it.each([
    ["another code", { ...refusal, code: "api_key_required" }],
    ["no company", { ...refusal, companies: [] }],
    ["a company the sheet cannot name", { ...refusal, companies: ["typesafe"] }],
  ])("does not take %s", (_what, answer) => {
    expect(aiConsentRefusalSchema.safeParse(answer).success).toBe(false);
  });
});

describe("the answer to a yes that notes acted on", () => {
  const accepted = {
    type: "consent.accepted",
    companies: ["sarvam", "openai"],
    notesStartedAt: 1_766_444_400_000,
  };

  it("names the companies and the notes", () => {
    expect(notesConsentAcceptedSchema.parse(accepted)).toEqual(accepted);
  });

  it.each([
    ["no notes", { ...accepted, notesStartedAt: null }],
    ["no company", { ...accepted, companies: [] }],
    ["a company the sheet cannot name", { ...accepted, companies: ["typesafe"] }],
  ])("does not take %s", (_what, answer) => {
    expect(notesConsentAcceptedSchema.safeParse(answer).success).toBe(false);
  });
});
