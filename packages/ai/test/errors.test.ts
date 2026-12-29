import { describe, expect, it } from "vitest";
import { APIError } from "@anthropic-ai/sdk";
import { AiTaskLimitError, describeAiError } from "../src/errors.js";

describe("provider error diagnostics", () => {
  it("keeps actionable status and request IDs without exposing credentials", () => {
    const error = APIError.generate(
      401,
      {
        type: "error",
        error: {
          type: "authentication_error",
          message: "Rejected sk-ant-private-key and Bearer another-secret",
        },
      },
      "Unauthorized",
      new Headers({ "request-id": "req_123", authorization: "Bearer header-secret" }),
      { request: { method: "post", url: "https://provider.test/messages?key=query-secret" } },
    );
    expect(error.request?.url).toContain("query-secret");
    const detail = describeAiError(error, "anthropic", "sk-ant-private-key");
    expect(detail).toMatchObject({
      status: 401,
      type: "authentication_error",
      requestId: "req_123",
    });
    expect(detail.userMessage).toContain("rejected the API key");
    expect(JSON.stringify(detail)).not.toContain("sk-ant-private-key");
    expect(JSON.stringify(detail)).not.toContain("another-secret");
    expect(JSON.stringify(detail)).not.toContain("query-secret");
    expect(JSON.stringify(detail)).not.toContain("header-secret");
    expect(detail).not.toHaveProperty("request");
  });

  it("explains a local tool limit without calling it a provider outage", () => {
    const failure = describeAiError(new AiTaskLimitError(), "anthropic", "");
    expect(failure.userMessage).toBe(
      "Conclave reached its tool limit. Try a narrower request.",
    );
  });

  it("explains incomplete generation without reporting an outage", () => {
    expect(
      describeAiError(
        new Error("Anthropic did not finish the response (max_tokens)."),
        "anthropic",
        "",
      ).userMessage,
    ).toBe(
      "The response was incomplete. Try a smaller request or another model.",
    );
  });

  it("explains billing and rate limits without showing raw provider responses", () => {
    expect(
      describeAiError(
        {
          status: 400,
          error: {
            error: {
              type: "invalid_request_error",
              message: "Your credit balance is too low",
            },
          },
        },
        "anthropic",
        "",
      ).userMessage,
    ).toContain("credits and billing");
    expect(
      describeAiError({ status: 429 }, "openai", "").userMessage,
    ).toContain("rate limited");
    expect(
      describeAiError({ status: 404 }, "anthropic", "").userMessage,
    ).toContain("model is unavailable");
  });
});
