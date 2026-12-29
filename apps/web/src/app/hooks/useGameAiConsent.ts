"use client";

import type { GameAiConsent } from "@conclave/apps-sdk";
import { aiConsentRefusalSchema } from "@conclave/meeting-core/ai-consent";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  readGameAnswersChoices,
  saveGameAnswersChoices,
  type ConsentCompany,
  type GameAnswersChoice,
} from "../lib/ai-consent";
import type { AiConsentController } from "./useAiConsent";

type Answers = GameAnswersChoice["answers"];

const answersIn = (choices: readonly GameAnswersChoice[], instanceId: string): Answers =>
  choices.find((choice) => choice.instanceId === instanceId)?.answers ?? {};

export interface GameAnswersController {
  answersFor: (instanceId: string) => Answers;
  choose: (instanceId: string, company: ConsentCompany, accepted: boolean) => void;
}

export function useGameAiConsent({
  agreedCompanies,
  agreeAfterRefusal,
}: Pick<AiConsentController, "agreedCompanies" | "agreeAfterRefusal">): {
  gameAiConsent: GameAiConsent;
  gameAnswers: GameAnswersController;
} {
  const [choices, setChoices] = useState(readGameAnswersChoices);
  useEffect(() => {
    if (choices.length > 0) saveGameAnswersChoices(choices);
  }, [choices]);

  const choose = useCallback<GameAnswersController["choose"]>((instanceId, company, accepted) => {
    setChoices((current) => [
      ...current.filter((choice) => choice.instanceId !== instanceId),
      { instanceId, answers: { ...answersIn(current, instanceId), [company]: accepted } },
    ]);
  }, []);

  const gameAnswers = useMemo<GameAnswersController>(
    () => ({ answersFor: (instanceId) => answersIn(choices, instanceId), choose }),
    [choices, choose],
  );

  const gameAiConsent = useMemo<GameAiConsent>(
    () => ({
      questionCompanies: () => agreedCompanies("gameQuestions"),
      answerCompanies: (instanceId) => {
        const answers = answersIn(choices, instanceId);
        return agreedCompanies("gameAnswers").filter((company) => answers[company] !== false);
      },
      agreeToStart: async (response, sentCompanies, signal) => {
        const refusal = aiConsentRefusalSchema.safeParse(response).data;
        if (!refusal) return "not_asked";
        return (await agreeAfterRefusal("gameQuestions", refusal, sentCompanies, signal))
          ? "agreed"
          : "declined";
      },
    }),
    [agreeAfterRefusal, agreedCompanies, choices],
  );

  return { gameAiConsent, gameAnswers };
}
