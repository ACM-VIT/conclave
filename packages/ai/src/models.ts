import { AI_GENERATION_LIMITS } from "@conclave/ai/limits";
export type TranscriptReasoningEffort =
  "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export type TranscriptTextVerbosity = "low" | "medium" | "high";

export type TranscriptTranscriptionProvider = "openai" | "sarvam";

export type AiTextProvider = "openai" | "anthropic";
export type AiDecisionProvider = "cloudflare" | "typesafe";
export type AiProvider =
  TranscriptTranscriptionProvider | AiTextProvider | AiDecisionProvider | "elevenlabs";

export const AI_DECISION_PROVIDERS: readonly AiDecisionProvider[] = ["cloudflare", "typesafe"];

export const isDecisionProvider = (value: unknown): value is AiDecisionProvider =>
  value === "cloudflare" || value === "typesafe";

export type TranscriptProviderKeyAvailability = Partial<
  Record<TranscriptTranscriptionProvider | AiTextProvider, boolean>
>;

export interface TranscriptTranscriptionModelConfig {
  id: string;
  label: string;
  provider: TranscriptTranscriptionProvider;
  description: string;
  supportsPrompt: boolean;
  supportsLanguageHint: boolean;
  supportsDelay: boolean;
  supportsRealtime: boolean;
}

export type TuningSupport = "supported" | "unsupported" | "unknown";

export interface TranscriptResponseModelConfig {
  maxOutputTokens?: number;
  provider: AiTextProvider;
  id: string;
  label: string;
  description: string;
  reasoningSupport: TuningSupport;
  textVerbositySupport: TuningSupport;
  supportsStructuredOutputs: boolean;
  minutesReasoningEffort?: TranscriptReasoningEffort;
  qaReasoningEffort?: TranscriptReasoningEffort;
  minutesVerbosity?: TranscriptTextVerbosity;
  qaVerbosity?: TranscriptTextVerbosity;
  minutesMaxOutputTokens: number;
  qaMaxOutputTokens: number;
}

type ModelTuningSupport = Pick<
  TranscriptResponseModelConfig,
  "reasoningSupport" | "textVerbositySupport"
>;

export const TRANSCRIPT_TRANSCRIPTION_MODELS = [
  {
    id: "gpt-live-transcribe",
    label: "GPT Live Transcribe",
    provider: "openai",
    description:
      "Best live transcription latency and word error rate for Realtime audio.",
    supportsPrompt: false,
    supportsLanguageHint: true,
    supportsDelay: true,
    supportsRealtime: true,
  },
  {
    id: "gpt-4o-transcribe",
    label: "GPT-4o Transcribe",
    provider: "openai",
    description: "Higher-accuracy request-response transcription model.",
    supportsPrompt: true,
    supportsLanguageHint: true,
    supportsDelay: false,
    supportsRealtime: false,
  },
  {
    id: "gpt-4o-mini-transcribe",
    label: "GPT-4o Mini Transcribe",
    provider: "openai",
    description: "Lower-cost request-response transcription model.",
    supportsPrompt: true,
    supportsLanguageHint: true,
    supportsDelay: false,
    supportsRealtime: false,
  },
  {
    id: "saaras:v3",
    label: "Sarvam Saaras v3",
    provider: "sarvam",
    description:
      "Indian language and code-mixed live transcription through Sarvam.",
    supportsPrompt: false,
    supportsLanguageHint: true,
    supportsDelay: false,
    supportsRealtime: true,
  },
] as const satisfies readonly TranscriptTranscriptionModelConfig[];

export const LIVE_TRANSCRIPT_TRANSCRIPTION_MODELS =
  TRANSCRIPT_TRANSCRIPTION_MODELS.filter((model) => model.supportsRealtime);

const RESPONSE_MODEL_CONFIGS = [
  {
    id: "gpt-6.1-sol",
    provider: "openai",
    label: "GPT-6.1 Sol",
    description: "Balanced speed, cost and intelligence.",
    reasoningSupport: "supported",
    textVerbositySupport: "supported",
    supportsStructuredOutputs: true,
    minutesReasoningEffort: "medium",
    qaReasoningEffort: "low",
    minutesVerbosity: "medium",
    qaVerbosity: "low",
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "gpt-6-luna",
    provider: "openai",
    label: "GPT-6 Luna",
    description: "Fast, efficient everyday assistance.",
    reasoningSupport: "supported",
    textVerbositySupport: "supported",
    supportsStructuredOutputs: true,
    minutesReasoningEffort: "medium",
    qaReasoningEffort: "low",
    minutesVerbosity: "medium",
    qaVerbosity: "low",
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "gpt-6-astra",
    provider: "openai",
    label: "GPT-6 Astra",
    description: "Most demanding reasoning and synthesis.",
    reasoningSupport: "supported",
    textVerbositySupport: "supported",
    supportsStructuredOutputs: true,
    minutesReasoningEffort: "medium",
    qaReasoningEffort: "low",
    minutesVerbosity: "medium",
    qaVerbosity: "low",
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "gpt-5.6-terra",
    provider: "openai",
    label: "GPT-5.6 Terra",
    description: "Best meeting reasoning, synthesis, and Q&A quality.",
    reasoningSupport: "supported",
    textVerbositySupport: "supported",
    supportsStructuredOutputs: true,
    minutesReasoningEffort: "high",
    qaReasoningEffort: "medium",
    minutesVerbosity: "medium",
    qaVerbosity: "low",
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "gpt-5.6-luna",
    provider: "openai",
    label: "GPT-5.6 Luna",
    description: "Fast for general meeting use cases.",
    reasoningSupport: "supported",
    textVerbositySupport: "supported",
    supportsStructuredOutputs: true,
    minutesReasoningEffort: "medium",
    qaReasoningEffort: "medium",
    minutesVerbosity: "medium",
    qaVerbosity: "low",
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "gpt-5.6-sol",
    provider: "openai",
    label: "GPT-5.6 Sol",
    description: "Highest quality frontier intelligence model.",
    reasoningSupport: "supported",
    textVerbositySupport: "supported",
    supportsStructuredOutputs: true,
    minutesReasoningEffort: "low",
    qaReasoningEffort: "low",
    minutesVerbosity: "low",
    qaVerbosity: "low",
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    label: "Claude Sonnet 5.5",
    description: "Balanced speed and quality for meeting summaries and tools.",
    reasoningSupport: "supported",
    textVerbositySupport: "unsupported",
    supportsStructuredOutputs: true,
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "claude-haiku-5-5",
    provider: "anthropic",
    label: "Claude Haiku 5.5",
    description: "Fast, efficient summaries and everyday questions.",
    reasoningSupport: "supported",
    textVerbositySupport: "unsupported",
    supportsStructuredOutputs: true,
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    label: "Claude Opus 5.5",
    description: "Complex synthesis and multi-step tool use.",
    reasoningSupport: "supported",
    textVerbositySupport: "unsupported",
    supportsStructuredOutputs: true,
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
  {
    id: "claude-fable-5-1",
    provider: "anthropic",
    label: "Claude Fable 5.1",
    description: "Most demanding reasoning and long-running work.",
    reasoningSupport: "supported",
    textVerbositySupport: "unsupported",
    supportsStructuredOutputs: true,
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  },
] as const satisfies readonly TranscriptResponseModelConfig[];

export const CURRENT_RESPONSE_MODELS = RESPONSE_MODEL_CONFIGS.filter(
  (model) => !model.id.startsWith("gpt-5.6-"),
);

export const DEFAULT_TRANSCRIPT_TRANSCRIPTION_MODEL =
  TRANSCRIPT_TRANSCRIPTION_MODELS[0].id;
export const DEFAULT_TRANSCRIPT_QA_MODEL = CURRENT_RESPONSE_MODELS[0].id;

export const getTranscriptTranscriptionModelConfig = (
  modelId: string,
): TranscriptTranscriptionModelConfig =>
  TRANSCRIPT_TRANSCRIPTION_MODELS.find((model) => model.id === modelId) ?? {
    id: modelId,
    label: modelId,
    provider: "openai",
    description: "Custom transcription model",
    supportsPrompt: false,
    supportsLanguageHint: true,
    supportsDelay: false,
    supportsRealtime: false,
  };

export const getTranscriptTranscriptionProvider = (
  modelId: string,
): TranscriptTranscriptionProvider =>
  getTranscriptTranscriptionModelConfig(modelId).provider;

export const normalizeRealtimeTranscriptModel = (
  modelId: string,
  fallback: string = DEFAULT_TRANSCRIPT_TRANSCRIPTION_MODEL,
): string => {
  const config = getTranscriptTranscriptionModelConfig(modelId);
  return config.supportsRealtime ? config.id : fallback;
};

export const getTranscriptResponseModelConfig = (
  modelId: string,
): TranscriptResponseModelConfig =>
  RESPONSE_MODEL_CONFIGS.find((model) => model.id === modelId) ??
  responseModelProfile(modelId) ?? {
    id: modelId,
    label: modelId,
    provider: "openai",
    description: "Custom OpenAI-compatible response model",
    reasoningSupport: "unknown",
    textVerbositySupport: "unknown",
    supportsStructuredOutputs: false,
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  };

const DOCUMENTED_OPENAI_TUNING: Readonly<
  Record<string, ModelTuningSupport | undefined>
> = {
  "gpt-6-sol": { reasoningSupport: "supported", textVerbositySupport: "unknown" },
  "gpt-6.2-sol": { reasoningSupport: "supported", textVerbositySupport: "unknown" },
  "gpt-6.2-astra": { reasoningSupport: "supported", textVerbositySupport: "unknown" },
  "gpt-6.3-astra": { reasoningSupport: "supported", textVerbositySupport: "supported" },
};

const openAiTuningSupport = (undatedId: string): ModelTuningSupport => {
  const { reasoningSupport, textVerbositySupport } =
    RESPONSE_MODEL_CONFIGS.find((model) => model.id === undatedId) ??
    DOCUMENTED_OPENAI_TUNING[undatedId] ?? {
      reasoningSupport: "unknown",
      textVerbositySupport: "unknown",
    };
  return { reasoningSupport, textVerbositySupport };
};

const responseModelProfile = (
  id: string,
): TranscriptResponseModelConfig | null => {
  if (id.length > 128) return null;
  const openai =
    /^gpt-((?:[6-9]|[1-9]\d+)(?:\.\d+)?)-(sol|luna|astra)(?:-(\d{4}-\d{2}-\d{2}))?$/.exec(
      id,
    );
  const claude =
    /^claude-(sonnet|haiku|opus|fable|mythos)-\d+(?:-\d+)*(?:-latest)?$/.exec(
      id,
    );
  if (!openai && !claude) return null;
  const provider: AiTextProvider = claude ? "anthropic" : "openai";
  const family = claude?.[1] ?? openai![2];
  return {
    id,
    provider,
    label: openai
      ? `GPT-${openai[1]} ${family[0].toUpperCase()}${family.slice(1)}${openai[3] ? ` (${openai[3]})` : ""}`
      : id,
    description: "Available from your provider account.",
    ...(claude
      ? { reasoningSupport: "unknown", textVerbositySupport: "unsupported" }
      : openAiTuningSupport(`gpt-${openai![1]}-${family}`)),
    supportsStructuredOutputs: true,
    minutesMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
    qaMaxOutputTokens: AI_GENERATION_LIMITS.outputTokens,
  };
};

export type AiModelCatalog = {
  provider: AiTextProvider;
  models: TranscriptResponseModelConfig[];
  source: "live" | "built-in";
  error?: string;
  status?: number;
};
export const AI_DEFAULT_MODELS = {
  assistant: DEFAULT_TRANSCRIPT_QA_MODEL,
  transcript: DEFAULT_TRANSCRIPT_TRANSCRIPTION_MODEL,
  games: "gpt-6-luna",
  voice: "gpt-realtime-1.5",
  moderation: "omni-moderation-latest",
  tts: "eleven_multilingual_v2",
  answers: "clef-flash",
} as const;

export const AI_ENDPOINTS = {
  openai: {
    apiBase: "https://api.openai.com/v1",
    realtime: "https://api.openai.com/v1/realtime",
    realtimeClientSecrets: "https://api.openai.com/v1/realtime/client_secrets",
    realtimeCalls: "https://api.openai.com/v1/realtime/calls",
  },
  anthropic: { apiBase: "https://api.anthropic.com" },
  sarvam: {
    transcription: "wss://api.sarvam.ai/speech-to-text/ws",
    textLanguage: "https://api.sarvam.ai/text-lid",
  },
  elevenlabs: { apiBase: "https://api.elevenlabs.io/v1" },
  cloudflare: { workersAi: "https://api.cloudflare.com/client/v4/accounts" },
  typesafe: {
    systemOne: "https://api.typesafe.ai/v1/systemone",
    models: "https://api.typesafe.ai/v1/models",
  },
} as const;

export const AI_PROVIDERS = {
  openai: {
    label: "OpenAI",
    keyEnv: "OPENAI_API_KEY",
    keysUrl: "https://platform.openai.com/api-keys",
  },
  anthropic: {
    label: "Anthropic",
    keyEnv: "ANTHROPIC_API_KEY",
    keysUrl: "https://console.anthropic.com/settings/keys",
  },
  elevenlabs: {
    label: "ElevenLabs",
    keyEnv: "ELEVENLABS_API_KEY",
    keysUrl: "https://elevenlabs.io/docs/api-reference/authentication",
  },
  sarvam: {
    label: "Sarvam",
    keyEnv: "SARVAM_API_KEY",
    keysUrl: "https://dashboard.sarvam.ai",
  },
  cloudflare: {
    label: "Cloudflare",
    keyEnv: "CLOUDFLARE_AI_API_KEY",
    keysUrl: "https://dash.cloudflare.com/profile/api-tokens",
  },
  typesafe: {
    label: "TypeSafe",
    keyEnv: "TYPESAFE_API_KEY",
    keysUrl: "https://console.typesafe.ai",
  },
} as const;

export type AiEnvironment = Partial<
  Record<
    | "OPENAI_API_KEY"
    | "ANTHROPIC_API_KEY"
    | "SARVAM_API_KEY"
    | "ELEVENLABS_API_KEY"
    | "CLOUDFLARE_AI_API_KEY"
    | "TYPESAFE_API_KEY"
    | "OPENAI_BASE_URL"
    | "CLOUDFLARE_AI_GATEWAY_OPENAI_URL"
    | "ANTHROPIC_BASE_URL"
    | "CLOUDFLARE_AI_GATEWAY_ANTHROPIC_URL"
    | "CONCLAVE_ASSISTANT_MODEL"
    | "CONCLAVE_AI_SETTINGS"
    | "SFU_GAME_AI_MODEL",
    string
  >
>;

export const getProviderApiKey = (
  env: AiEnvironment,
  provider: AiProvider,
): string => env[AI_PROVIDERS[provider].keyEnv]?.trim() || "";

export const getResponseProvider = (model: string): AiTextProvider =>
  getTranscriptResponseModelConfig(model).provider;

export const isResponseModel = (model: string): boolean =>
  RESPONSE_MODEL_CONFIGS.some((entry) => entry.id === model) ||
  responseModelProfile(model) !== null;

export const isBuiltInResponseModel = (model: string): boolean =>
  RESPONSE_MODEL_CONFIGS.some((entry) => entry.id === model);

export const resolveConfiguredResponseModel = (
  value: string | undefined,
  fallback: string,
): string => {
  const model = value?.trim() || fallback;
  if (!isResponseModel(model))
    throw new Error(`Unsupported AI response model: ${model}`);
  return model;
};

export const readAiEnvironment = (
  source: Record<string, string | undefined>,
): AiEnvironment => ({
  OPENAI_API_KEY: source.OPENAI_API_KEY,
  ANTHROPIC_API_KEY: source.ANTHROPIC_API_KEY,
  SARVAM_API_KEY: source.SARVAM_API_KEY,
  ELEVENLABS_API_KEY: source.ELEVENLABS_API_KEY,
  CLOUDFLARE_AI_API_KEY: source.CLOUDFLARE_AI_API_KEY,
  TYPESAFE_API_KEY: source.TYPESAFE_API_KEY,
  CONCLAVE_AI_SETTINGS: source.CONCLAVE_AI_SETTINGS,
  OPENAI_BASE_URL: source.OPENAI_BASE_URL,
  CLOUDFLARE_AI_GATEWAY_OPENAI_URL: source.CLOUDFLARE_AI_GATEWAY_OPENAI_URL,
  ANTHROPIC_BASE_URL: source.ANTHROPIC_BASE_URL,
  CLOUDFLARE_AI_GATEWAY_ANTHROPIC_URL:
    source.CLOUDFLARE_AI_GATEWAY_ANTHROPIC_URL,
  CONCLAVE_ASSISTANT_MODEL: source.CONCLAVE_ASSISTANT_MODEL,
  SFU_GAME_AI_MODEL: source.SFU_GAME_AI_MODEL,
});

export const isProviderApiKey = (
  provider: AiProvider,
  key: string,
): boolean => {
  if (provider === "anthropic") return key.startsWith("sk-ant-");
  if (provider === "openai")
    return key.startsWith("sk-") && !key.startsWith("sk-ant-");
  if (provider === "cloudflare")
    return /^[A-Za-z0-9]{8,64}:\S+$/.test(key.trim());
  return Boolean(key.trim());
};
