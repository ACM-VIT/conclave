import { roomAiFeatureDefaults } from "./roomAiSettings.js";
import {
  AI_PROVIDERS,
  getProviderApiKey,
  isProviderApiKey,
  CURRENT_RESPONSE_MODELS,
  getResponseProvider,
  isResponseModel,
  LIVE_TRANSCRIPT_TRANSCRIPTION_MODELS,
  type AiEnvironment,
  type AiTextProvider,
  type AiModelCatalog,
} from "@conclave/ai/models";
import { DECISION_MODELS } from "@conclave/ai/decisions";
import { fetchAiModelCatalog } from "@conclave/ai/server";
import { AI_FEATURES, featureProvider, isAiFeature, resolveAiFeatureSettings, validateFeaturePatch, type AiFeature, type RoomAiFeatureSettings } from "@conclave/ai/room-settings";
import {
  ROOM_AI_PROVIDERS,
  type RoomAiProvider,
  type RoomAiState,
} from "@conclave/ai/room";

const isTextProvider = (provider: string): provider is AiTextProvider =>
  provider === "openai" || provider === "anthropic";

type RoomAiKey = { apiKey: string; ownerId: string; textModel: string | null; textModels: readonly string[] };

export class RoomAiCredentials {
  #keys = new Map<RoomAiProvider, RoomAiKey>();
  #chosenModel: string | null = null;
  #automaticModel: string | null = null;
  #features: RoomAiFeatureSettings = {};
  #keyRevision = 0;
  #lastOperation = 0;
  #storedOperations = new Map<RoomAiProvider, number>();

  get keyRevision(): number {
    return this.#keyRevision;
  }
  #catalogs = new Map<
    AiTextProvider,
    {
      apiKey: string;
      expiresAt: number;
      result: Promise<AiModelCatalog>;
    }
  >();

  async models(
    provider: AiTextProvider,
    env: AiEnvironment,
    options: { apiKey?: string; refresh?: boolean } = {},
  ): Promise<AiModelCatalog> {
    const apiKey =
      options.apiKey ??
      (getProviderApiKey(env, provider) || this.get(provider) || "");
    if (options.apiKey !== undefined)
      return fetchAiModelCatalog({ provider, apiKey, env });
    const cached = this.#catalogs.get(provider);
    if (
      !options.refresh &&
      cached?.apiKey === apiKey &&
      cached.expiresAt > Date.now()
    )
      return cached.result;
    const result = fetchAiModelCatalog({ provider, apiKey, env });
    this.#catalogs.set(provider, {
      apiKey,
      expiresAt: Date.now() + 300_000,
      result,
    });
    return result;
  }

  get assistantModel(): string | null {
    return this.#chosenModel ?? this.#automaticModel;
  }

  get hasAssistantModelSelection(): boolean {
    return this.assistantModel !== null || this.#features.assistant?.model !== undefined;
  }

  get featureSettings(): RoomAiFeatureSettings {
    return structuredClone(this.#features);
  }

  effectiveFeatureSettings(env: AiEnvironment = {}): RoomAiFeatureSettings {
    const defaults = { ...env, ...(this.assistantModel ? { CONCLAVE_ASSISTANT_MODEL: this.assistantModel } : {}) };
    const settings = roomAiFeatureDefaults(defaults, this.featureSettings);
    for (const feature of Object.keys(AI_FEATURES).filter(isAiFeature)) {
      const chosen = this.#features[feature]?.model;
      if (chosen !== undefined) {
        if (!this.#mayUseModel(feature, chosen, env)) settings[feature] = { ...settings[feature], enabled: false };
        continue;
      }
      const { model } = resolveAiFeatureSettings(defaults, feature, settings);
      const working = this.#workingModel(feature, model, env);
      if (working !== model) settings[feature] = { ...settings[feature], model: working };
    }
    return settings;
  }

  #contributedModels(feature: AiFeature): string[] {
    if (AI_FEATURES[feature].kind === "text")
      return [...this.#keys.values()].flatMap(({ textModel }) => textModel ?? []);
    const models = feature === "transcription" ? LIVE_TRANSCRIPT_TRANSCRIPTION_MODELS : feature === "answers" ? DECISION_MODELS : [];
    return models
      .filter(({ id, provider }) => {
        const key = this.#keys.get(provider);
        return key && (feature !== "answers" || !isTextProvider(provider) || key.textModels.includes(id));
      })
      .map(({ id }) => id);
  }

  #mayUseModel(feature: AiFeature, model: string, env: AiEnvironment): boolean {
    const provider = featureProvider(feature, model);
    if (feature !== "answers" || !isTextProvider(provider) || getProviderApiKey(env, provider)) return true;
    return this.#keys.get(provider)?.textModels.includes(model) ?? true;
  }

  #workingModel(feature: AiFeature, model: string, env: AiEnvironment): string {
    const contributed = this.#contributedModels(feature);
    const singlePurpose = contributed.find((id) => !isTextProvider(featureProvider(feature, id)));
    if (singlePurpose) return singlePurpose;
    const provider = featureProvider(feature, model);
    if (getProviderApiKey(env, provider)) return model;
    const key = provider === "elevenlabs" ? undefined : this.#keys.get(provider);
    if (key && (AI_FEATURES[feature].kind !== "text" || model === this.#chosenModel)) return model;
    return key?.textModel ?? contributed[0] ?? model;
  }

  configureFeature(feature: AiFeature, input: unknown, actorId: string, isHost: boolean, env: AiEnvironment = {}): void {
    const patch = validateFeaturePatch(feature, input);
    const current = resolveAiFeatureSettings({ ...env, ...(this.assistantModel ? { CONCLAVE_ASSISTANT_MODEL: this.assistantModel } : {}) }, feature, this.effectiveFeatureSettings(env));
    const provider = featureProvider(feature, patch.model ?? current.model);
    const ownsKey = !getProviderApiKey(env, provider) && provider !== "elevenlabs" && this.#keys.get(provider)?.ownerId === actorId;
    if (!isHost && !ownsKey) throw new Error("Only a host or this provider's key contributor can change these settings.");
    const saved = this.#features[feature]?.model;
    const model = patch.model ?? saved;
    const needsModel = model !== undefined && (model !== saved || patch.enabled === true);
    if (needsModel && !this.#mayUseModel(feature, model, env))
      throw new Error("This key can't use that model. Choose another one.");
    this.#features[feature] = { ...this.#features[feature], ...patch };
  }

  setModel(
    model: string,
    actorId: string,
    isHost: boolean,
    env: AiEnvironment = {},
  ): void {
    if (!isResponseModel(model))
      throw new Error("Choose a supported assistant model.");
    const provider = getResponseProvider(model);
    const ownsEffectiveKey =
      !getProviderApiKey(env, provider) &&
      this.#keys.get(provider)?.ownerId === actorId;
    if (!isHost && !ownsEffectiveKey) {
      throw new Error(
        "Only a host or this provider's room-key contributor can change its model.",
      );
    }
    this.#chosenModel = model;
    this.#features.assistant = { ...this.#features.assistant, model };
  }

  get(provider: RoomAiProvider): string | undefined {
    return this.#keys.get(provider)?.apiKey;
  }

  assertCanSet(provider: RoomAiProvider, apiKey: string, actorId: string, isHost: boolean): void {
    if (apiKey.length > 512 || !isProviderApiKey(provider, apiKey))
      throw new Error(
        provider === "cloudflare"
          ? "Enter a valid Cloudflare account ID and API token."
          : `Enter a valid ${AI_PROVIDERS[provider].label} API key.`,
      );
    this.assertOwner(provider, actorId, isHost);
  }

  beginKeyCheck(provider: RoomAiProvider, apiKey: string, actorId: string, isHost: boolean): number {
    this.assertCanSet(provider, apiKey, actorId, isHost);
    return ++this.#lastOperation;
  }

  set(
    provider: RoomAiProvider,
    input: string,
    actorId: string,
    isHost: boolean,
    env: AiEnvironment = {},
    {
      textModels = CURRENT_RESPONSE_MODELS.filter((model) => model.provider === provider).map(({ id }) => id),
      textModel = textModels[0] ?? null,
      mayPickChatModel = true,
      operation = ++this.#lastOperation,
    }: { textModels?: readonly string[]; textModel?: string | null; mayPickChatModel?: boolean; operation?: number } = {},
  ): void {
    const apiKey = input.trim();
    this.assertCanSet(provider, apiKey, actorId, isHost);
    if (operation < (this.#storedOperations.get(provider) ?? 0))
      throw new Error("This key changed while yours was checked. Try again.");
    this.#storedOperations.set(provider, operation);
    this.#keys.set(provider, { apiKey, ownerId: actorId, textModel, textModels });
    ++this.#keyRevision;
    if (isTextProvider(provider)) this.#catalogs.delete(provider);
    if (
      isTextProvider(provider) &&
      !getProviderApiKey(env, provider) &&
      ((mayPickChatModel && !this.hasAssistantModelSelection) || this.#automaticModelUses(provider))
    ) {
      this.#automaticModel = textModel;
    }
  }

  remove(provider: RoomAiProvider, actorId: string, isHost: boolean): void {
    this.assertOwner(provider, actorId, isHost);
    this.#storedOperations.set(provider, ++this.#lastOperation);
    this.#keys.delete(provider);
    if (this.#automaticModelUses(provider)) this.#automaticModel = null;
    ++this.#keyRevision;
    if (isTextProvider(provider)) this.#catalogs.delete(provider);
  }

  #automaticModelUses(provider: RoomAiProvider): boolean {
    return this.#automaticModel !== null && getResponseProvider(this.#automaticModel) === provider;
  }

  private assertOwner(
    provider: RoomAiProvider,
    actorId: string,
    isHost: boolean,
  ): void {
    const existing = this.#keys.get(provider);
    if (existing && existing.ownerId !== actorId && !isHost)
      throw new Error("Only the key's contributor or a host can change it.");
  }

  status(env: AiEnvironment): RoomAiState {
    const assistantModel = this.assistantModel || (env.CONCLAVE_ASSISTANT_MODEL && isResponseModel(env.CONCLAVE_ASSISTANT_MODEL) ? env.CONCLAVE_ASSISTANT_MODEL : null);
    const features = this.effectiveFeatureSettings(env);
    return {
      ...Object.fromEntries(
        ROOM_AI_PROVIDERS.map((provider) => {
          if (getProviderApiKey(env, provider)) return [provider, { source: "deployment" }];
          const key = this.#keys.get(provider);
          if (!key) return [provider, { source: null }];
          return [provider, { source: "room", ownerId: key.ownerId, ...(key.textModel ? { model: key.textModel } : {}) }];
        }),
      ),
      assistantModel,
      ...(Object.keys(features).length ? { features } : {}),
    } as RoomAiState;
  }

  clear(): void {
    const operation = ++this.#lastOperation;
    for (const provider of ROOM_AI_PROVIDERS) this.#storedOperations.set(provider, operation);
    this.#keys.clear();
    ++this.#keyRevision;
    this.#catalogs.clear();
    this.#chosenModel = null;
    this.#automaticModel = null;
    this.#features = {};
  }
}
