import type { AiEnvironment } from "@conclave/ai/models";
import {
  decisionModel,
  hasDecisionCredential,
  readDecisionCredentials,
  runDecisionBatches,
  type DecisionProvider,
} from "@conclave/ai/decisions";
import {
  resolveAiFeatureSettings,
  roomAiFeatureSettingsFromEnvironment,
} from "@conclave/ai/room-settings";
import type { GameDecider } from "./types.js";

export type GameDeciderOptions = {
  fetchImpl?: typeof fetch;
  disabled?: boolean;
};

const resolveGameDecisions = (env: AiEnvironment, { disabled }: GameDeciderOptions = {}) => {
  if (disabled ?? /^(0|false)$/i.test(process.env.SFU_GAME_DECISIONS_ENABLED || "")) return null;
  const settings = resolveAiFeatureSettings(env, "answers", roomAiFeatureSettingsFromEnvironment(env));
  if (!settings.enabled) return null;
  const model = decisionModel(settings.model);
  if (!model) return null;
  const credentials = readDecisionCredentials(env);
  return hasDecisionCredential(credentials, model.provider) ? { settings, model, credentials } : null;
};

export const gameDecisionCompany = (env: AiEnvironment): DecisionProvider | null =>
  resolveGameDecisions(env)?.model.provider ?? null;

export const createGameDecider = (
  env: AiEnvironment,
  options: GameDeciderOptions = {},
): GameDecider | null => {
  const decisions = resolveGameDecisions(env, options);
  if (!decisions) return null;
  const { settings, model, credentials } = decisions;
  return ({ state, questions, signal }) =>
    runDecisionBatches({
      model: model.id,
      credentials,
      state,
      questions,
      signal,
      timeoutMs: settings.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
};
