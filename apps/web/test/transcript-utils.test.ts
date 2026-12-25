import { fakeSecretKey } from "@conclave/meeting-core/test-fixtures";
import { describe, expect, it } from "vitest";
import {
  createSilentPcm16Base64,
  redactSensitiveText,
} from "../transcript-worker/src/utils";

describe("redactSensitiveText", () => {
  it("redacts OpenAI-looking keys from propagated errors", () => {
    expect(
      redactSensitiveText(
        `Incorrect API key provided: ${fakeSecretKey("sk", "project_1234567890abcdef")}`,
      ),
    ).toBe("Incorrect API key provided: sk-...[redacted]");
  });

  it("leaves ordinary text unchanged", () => {
    expect(redactSensitiveText("Realtime transcription failed.")).toBe(
      "Realtime transcription failed.",
    );
  });
});

describe("createSilentPcm16Base64", () => {
  it("holds two zero bytes for every sample", () => {
    expect(createSilentPcm16Base64(2400)).toBe(Buffer.alloc(4800).toString("base64"));
  });
});
