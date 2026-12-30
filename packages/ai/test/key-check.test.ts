import { afterEach, describe, expect, it, vi } from "vitest";
import { checkProviderKey } from "../src/server.js";

afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: unknown = {}) => {
  const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    Response.json(body, { status }),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};

describe("provider key check", () => {
  it.each([
    ["openai", "sk-fixture", 401, "rejected"],
    ["anthropic", "sk-ant-fixture", 401, "rejected"],
    ["sarvam", "fixture", 403, "rejected"],
    ["cloudflare", "0123456789:fixture", 401, "rejected"],
    ["cloudflare", "0123456789:fixture", 404, "rejected"],
    ["typesafe", "fixture", 401, "rejected"],
    ["openai", "sk-fixture", 500, "unreachable"],
    ["sarvam", "fixture", 502, "unreachable"],
    ["cloudflare", "0123456789:fixture", 503, "unreachable"],
    ["typesafe", "fixture", 302, "unreachable"],
    ["sarvam", "fixture", 404, "unreachable"],
    ["sarvam", "fixture", 405, "unreachable"],
    ["cloudflare", "0123456789:fixture", 405, "unreachable"],
    ["typesafe", "fixture", 404, "unreachable"],
    ["typesafe", "fixture", 405, "unreachable"],
    ["openai", "sk-fixture", 403, "accepted"],
    ["anthropic", "sk-ant-fixture", 429, "accepted"],
    ["sarvam", "fixture", 400, "accepted"],
    ["sarvam", "fixture", 429, "accepted"],
    ["cloudflare", "0123456789:fixture", 200, "accepted"],
    ["cloudflare", "0123456789:fixture", 429, "accepted"],
    ["typesafe", "fixture", 429, "accepted"],
    ["typesafe", "fixture", 200, "accepted"],
  ] as const)("%s %s answering %i is %s", async (provider, apiKey, status, result) => {
    answer(status);
    expect((await checkProviderKey({ provider, apiKey, env: {} })).result).toBe(result);
  });

  it("calls a provider unreachable when the request itself fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    for (const [provider, apiKey] of [["openai", "sk-fixture"], ["sarvam", "fixture"], ["cloudflare", "0123456789:fixture"], ["typesafe", "fixture"]] as const) {
      expect((await checkProviderKey({ provider, apiKey, env: {} })).result).toBe("unreachable");
    }
  });

  it("sends each key only to its own provider and never in the address", async () => {
    const fetcher = answer(200, { data: [] });
    await checkProviderKey({ provider: "sarvam", apiKey: "sarvam-fixture", env: {} });
    await checkProviderKey({ provider: "cloudflare", apiKey: "0123456789:token-fixture", env: {} });
    await checkProviderKey({ provider: "typesafe", apiKey: "typesafe-fixture", env: {} });
    const calls = fetcher.mock.calls.map(([url, init]) => ({ url: String(url), headers: init?.headers }));
    expect(calls).toEqual([
      { url: "https://api.sarvam.ai/text-lid", headers: { "api-subscription-key": "sarvam-fixture", "content-type": "application/json" } },
      { url: "https://api.cloudflare.com/client/v4/accounts/0123456789/ai/models/search?per_page=1", headers: { authorization: "Bearer token-fixture" } },
      { url: "https://api.typesafe.ai/v1/models", headers: { authorization: "Bearer typesafe-fixture" } },
    ]);
  });

  it("offers a text model the key can use, or none for a key without one", async () => {
    answer(200, { data: [{ id: "gpt-6-luna", created: 2 }, { id: "gpt-6.1-sol", created: 1 }] });
    expect(await checkProviderKey({ provider: "openai", apiKey: "sk-a", env: {} })).toMatchObject({ result: "accepted", model: "gpt-6.1-sol" });
    expect(await checkProviderKey({ provider: "openai", apiKey: "sk-a", env: {}, wantedModel: "gpt-6-luna" })).toMatchObject({ result: "accepted", model: "gpt-6-luna" });
    answer(200, { data: [{ id: "gpt-6-luna", created: 2 }] });
    expect(await checkProviderKey({ provider: "openai", apiKey: "sk-b", env: {}, wantedModel: "gpt-6.1-sol" })).toMatchObject({ result: "accepted", model: "gpt-6-luna" });
    expect(await checkProviderKey({ provider: "openai", apiKey: "sk-b", env: {} })).toEqual({ result: "accepted", model: "gpt-6-luna", models: ["gpt-6-luna"] });
    answer(200, { data: [{ id: "gpt-realtime-2.1" }] });
    expect(await checkProviderKey({ provider: "openai", apiKey: "sk-c", env: {} })).toMatchObject({ result: "accepted", model: null });
    answer(403);
    expect(await checkProviderKey({ provider: "anthropic", apiKey: "sk-ant-d", env: {} })).toMatchObject({ result: "accepted", model: "claude-sonnet-5-5" });
  });
});
