import { AI_CONSENT_REQUIRED, type AiConsentCompany } from "@conclave/meeting-core/ai-consent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AiConsentRequiredError, streamConclaveAssistant } from "../src/app/lib/conclave-assistant";

const fetcher = vi.fn();
const ask = (agreedCompanies: AiConsentCompany[]) =>
  streamConclaveAssistant({
    answerId: "answer",
    question: "When is the launch?",
    relayToken: "token",
    agreedCompanies,
    history: [],
    transcript: "",
    transcriptActive: false,
    onDelta: vi.fn(),
    onReasoning: vi.fn(),
    onTask: vi.fn(),
    onRelay: vi.fn(),
  });

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("sends the companies the person agreed to", async () => {
  fetcher.mockResolvedValue(
    new Response('data: {"type":"done"}\n\n', { headers: { "content-type": "text/event-stream" } }),
  );
  await ask(["openai", "anthropic"]);
  expect(JSON.parse(fetcher.mock.calls[0][1].body).agreedCompanies).toEqual(["openai", "anthropic"]);
});

it("hands over the companies that the server named when it refused", async () => {
  const refusal = { code: AI_CONSENT_REQUIRED, companies: ["anthropic"] };
  fetcher.mockResolvedValue(Response.json(refusal, { status: 403 }));
  const failure = await ask(["openai"]).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(AiConsentRequiredError);
  expect(failure).toMatchObject({ refusal });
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

it.each([
  ["finished", 'data: {"type":"delta","delta":"Friday"}\n\ndata: {"type":"done"}\n\n', "done"],
  ["cut off", 'data: {"type":"delta","delta":"Friday"}\n\n', "cut_off"],
])("tells an answer that was %s from any other", async (_what, body, status) => {
  fetcher.mockResolvedValue(new Response(body, { headers: { "content-type": "text/event-stream" } }));
  expect(await ask(["openai"])).toEqual({ status, text: "Friday" });
});
