import {
  AI_ENDPOINTS,
  CURRENT_RESPONSE_MODELS,
  type AiEnvironment,
  type AiProvider,
} from "@conclave/ai/models";
import type { RoomAiProvider } from "@conclave/ai/room";
import { fetchAiModelCatalog } from "#catalog-server";

export type ProviderKeyCheck =
  | { result: "accepted"; model: string | null; models: string[] }
  | { result: "rejected" | "unreachable" };

const CHECK_TIMEOUT_MS = 7000;

const LIMITED_KEY = [402, 429];

type Probe = { url: string; init: RequestInit; rejected: readonly number[]; confirmed: readonly number[] };

const bearer = (token: string): RequestInit => ({
  headers: { authorization: `Bearer ${token}` },
});

const probes: Record<Exclude<RoomAiProvider, "openai" | "anthropic">, (apiKey: string) => Probe> = {
  sarvam: (apiKey) => ({
    url: AI_ENDPOINTS.sarvam.textLanguage,
    init: {
      method: "POST",
      headers: { "api-subscription-key": apiKey, "content-type": "application/json" },
      body: "{}",
    },
    rejected: [401, 403],
    confirmed: [400, 422, ...LIMITED_KEY],
  }),
  cloudflare: (apiKey) => {
    const separator = apiKey.indexOf(":");
    return {
      url: `${AI_ENDPOINTS.cloudflare.workersAi}/${apiKey.slice(0, separator)}/ai/models/search?per_page=1`,
      init: bearer(apiKey.slice(separator + 1)),
      rejected: [400, 401, 403, 404],
      confirmed: LIMITED_KEY,
    };
  },
  typesafe: (apiKey) => ({
    url: AI_ENDPOINTS.typesafe.models,
    init: bearer(apiKey),
    rejected: [401, 403],
    confirmed: LIMITED_KEY,
  }),
};

const checkTextProviderKey = async (
  provider: Extract<AiProvider, "openai" | "anthropic">,
  apiKey: string,
  env: AiEnvironment,
  wantedModel?: string,
): Promise<ProviderKeyCheck> => {
  const catalog = await fetchAiModelCatalog({ provider, apiKey, env });
  if (catalog.status === 401) return { result: "rejected" };
  const answered = catalog.source === "live" || catalog.status === 403 || catalog.status === 429;
  if (!answered) return { result: "unreachable" };
  const preferred = CURRENT_RESPONSE_MODELS.find((model) => model.provider === provider)?.id;
  const offered = (id: string | undefined) => catalog.models.find((entry) => entry.id === id);
  const model = offered(wantedModel) ?? offered(preferred) ?? catalog.models[0];
  return { result: "accepted", model: model?.id ?? null, models: catalog.models.map(({ id }) => id) };
};

export async function checkProviderKey(options: {
  provider: RoomAiProvider;
  apiKey: string;
  env: AiEnvironment;
  wantedModel?: string;
}): Promise<ProviderKeyCheck> {
  const { provider, apiKey, env, wantedModel } = options;
  if (provider === "openai" || provider === "anthropic")
    return checkTextProviderKey(provider, apiKey, env, wantedModel);
  const { url, init, rejected, confirmed } = probes[provider](apiKey);
  try {
    const { ok, status } = await fetch(url, {
      ...init,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (rejected.includes(status)) return { result: "rejected" };
    return ok || confirmed.includes(status) ? { result: "accepted", model: null, models: [] } : { result: "unreachable" };
  } catch {
    return { result: "unreachable" };
  }
}
