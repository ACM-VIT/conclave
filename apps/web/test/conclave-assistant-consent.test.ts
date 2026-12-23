import { AI_CONSENT_REQUIRED, type AiConsentCompany } from "@conclave/meeting-core/ai-consent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AiConsentRequiredError, streamConclaveAssistant } from "../src/app/lib/conclave-assistant";

const fetcher = vi.fn();
const onAccepted = vi.fn();
const ask = (agreedCompanies: AiConsentCompany[]) =>
  streamConclaveAssistant({
    answerId: "answer",
    question: "When is the launch?",
    relayToken: "token",
    agreedCompanies,
    history: [],
    transcript: "",
    transcriptActive: false,
    onAccepted,
    onDelta: vi.fn(),
    onReasoning: vi.fn(),
    onTask: vi.fn(),
    onRelay: vi.fn(),
  });

beforeEach(() => {
  fetcher.mockReset();
  onAccepted.mockReset();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("sends the companies the person agreed to, and says when the server took the question", async () => {
  fetcher.mockResolvedValue(
    new Response('data: {"type":"done"}\n\n', { headers: { "content-type": "text/event-stream" } }),
  );
  await ask(["openai", "anthropic"]);
  expect(JSON.parse(fetcher.mock.calls[0][1].body).agreedCompanies).toEqual(["openai", "anthropic"]);
  expect(onAccepted).toHaveBeenCalledTimes(1);
});

it("hands over the companies that the server named when it refused", async () => {
  const refusal = { code: AI_CONSENT_REQUIRED, companies: ["anthropic"] };
  fetcher.mockResolvedValue(Response.json(refusal, { status: 403 }));
  const failure = await ask(["openai"]).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(AiConsentRequiredError);
  expect(failure).toMatchObject({ refusal });
  expect(onAccepted).not.toHaveBeenCalled();
});

it("gives up on a question that the server never takes", async () => {
  vi.useFakeTimers();
  fetcher.mockImplementation(
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const failure = expect(ask(["openai"])).rejects.toThrow("Conclave took too long to answer.");
  await vi.advanceTimersByTimeAsync(20_000);
  await failure;
});
