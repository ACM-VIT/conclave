import {
  getResponseProvider,
  getTranscriptResponseModelConfig,
  isBuiltInResponseModel,
  type TranscriptTextVerbosity,
} from "@conclave/ai/models";
import {
  fetchAiModelCatalog,
  successfulModelVerifications,
  modelVerificationCacheKey,
} from "#catalog-server";
import { createOpenAiTextSession, generateOpenAiText } from "#openai";
import { createAnthropicTextSession, generateAnthropicText } from "#anthropic";
import type { AiTextOptions, AiTextSession } from "#types";
import { resolveAiFeatureSettings } from "@conclave/ai/room-settings";
import { AI_GENERATION_LIMITS } from "@conclave/ai/limits";

export type * from "#types";
export { createOpenAiClient } from "#openai";
export { AiTaskLimitError, describeAiError } from "#errors";
export { fetchAiModelCatalog };
export { checkProviderKey, type ProviderKeyCheck } from "#key-check";

const ANSWER_LENGTH_INSTRUCTIONS: Record<TranscriptTextVerbosity, string> = {
  low: "Keep the final answer concise.",
  medium: "Use a moderate amount of detail in the final answer.",
  high: "Provide a thorough, detailed final answer.",
};

function featureOptions(options: AiTextOptions): AiTextOptions {
  if (!options.feature) return options;
  const settings = resolveAiFeatureSettings(options.env, options.feature);
  if (!settings.enabled) throw new Error("This AI feature is disabled in Room AI settings.");
  const customVerbosity = settings.verbosity === "default" ? undefined : settings.verbosity;
  const tunesVerbosity = getTranscriptResponseModelConfig(options.model).textVerbositySupport === "supported";
  return {
    ...options,
    maxOutputTokens: settings.maxOutputTokens,
    researchTokens: settings.researchTokens,
    maxSearchUses: settings.maxSearchUses,
    timeoutMs: settings.timeoutMs,
    instructions: [options.instructions, settings.instructions, customVerbosity && !tunesVerbosity ? ANSWER_LENGTH_INSTRUCTIONS[customVerbosity] : ""].filter(Boolean).join("\n\n"),
    reasoningEffort: settings.reasoningEffort !== "default" ? settings.reasoningEffort : getResponseProvider(options.model) === "anthropic" ? undefined : options.reasoningEffort,
    ...(customVerbosity ? { verbosity: tunesVerbosity ? customVerbosity : undefined } : {}),
    tools: settings.searchEnabled ? [...(options.tools ?? []), ...(options.tools?.some(tool => tool.type === "web_search") ? [] : [{ type: "web_search" as const }])] : options.tools?.filter(tool => tool.type !== "web_search"),
  };
}

async function resolveDiscoveredOptions(
  options: AiTextOptions,
): Promise<AiTextOptions> {
  if (isBuiltInResponseModel(options.model)) return options;
  options.signal?.throwIfAborted();
  const provider = getResponseProvider(options.model);
  const cacheKey = await modelVerificationCacheKey({ ...options, provider });
  options.signal?.throwIfAborted();
  for (const [key, entry] of successfulModelVerifications) {
    if (entry.expiresAt <= Date.now()) successfulModelVerifications.delete(key);
  }
  let model = successfulModelVerifications.get(cacheKey)?.model;
  if (!model) {
    const catalog = await fetchAiModelCatalog({
      ...options,
      provider,
      includeSnapshots: true,
    });
    if (catalog.source !== "live")
      throw Object.assign(
        new Error(
          catalog.error ??
            "Could not verify the selected model. Refresh models and retry.",
        ),
        catalog.status ? { status: catalog.status } : {},
      );
    model = catalog.models.find((entry) => entry.id === options.model);
    if (!model)
      throw Object.assign(
        new Error("The selected model is unavailable for this account."),
        { status: 404 },
      );
    while (successfulModelVerifications.size >= 128)
      successfulModelVerifications.delete(
        successfulModelVerifications.keys().next().value!,
      );
    successfulModelVerifications.set(cacheKey, {
      expiresAt: Date.now() + 60_000,
      model,
    });
  }
  return {
    ...options,
    maxOutputTokens: Math.min(
      options.maxOutputTokens,
      model.maxOutputTokens ?? AI_GENERATION_LIMITS.maxOutputTokens,
    ),
    reasoningEffort:
      model.reasoningSupport === "supported"
        ? options.reasoningEffort
        : undefined,
    researchTokens: Math.min(options.researchTokens ?? AI_GENERATION_LIMITS.researchTokens, model.maxOutputTokens ?? AI_GENERATION_LIMITS.maxOutputTokens),
  };
}

export const generateAiText = async (
  options: AiTextOptions & { input: string },
): Promise<string> => {
  options = { ...options, ...featureOptions(options) };
  const signal = options.timeoutMs
    ? AbortSignal.any([
        ...(options.signal ? [options.signal] : []),
        AbortSignal.timeout(options.timeoutMs),
      ])
    : options.signal;
  const request = {
    ...options,
    ...(await resolveDiscoveredOptions({ ...options, signal })),
    signal,
  };
  return getResponseProvider(options.model) === "anthropic"
    ? generateAnthropicText(request)
    : generateOpenAiText(request);
};

const createProviderSession = (options: AiTextOptions): AiTextSession =>
  getResponseProvider(options.model) === "anthropic"
    ? createAnthropicTextSession(options)
    : createOpenAiTextSession(options);

export const createAiTextSession = (options: AiTextOptions): AiTextSession => {
  options = featureOptions(options);
  if (options.timeoutMs) options = { ...options, signal: AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(options.timeoutMs)]) };
  let session: AiTextSession | undefined;
  return {
    async *stream(input) {
      session ??= createProviderSession(
        await resolveDiscoveredOptions(options),
      );
      yield* session.stream(input);
    },
  };
};
