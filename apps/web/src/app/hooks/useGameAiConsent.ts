"use client";

import type { GameAiConsent } from "@conclave/apps-sdk";
import { aiConsentRefusalSchema } from "@conclave/meeting-core/ai-consent";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  readGameAnswersChoice,
  saveGameAnswersChoice,
  type ConsentCompany,
  type GameAnswersChoice,
} from "../lib/ai-consent";
import type { AiConsentController } from "./useAiConsent";

type Answers = GameAnswersChoice["answers"];

const answersIn = (choice: GameAnswersChoice | null, instanceId: string): Answers =>
  choice?.instanceId === instanceId ? choice.answers : {};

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
  const [choice, setChoice] = useState(readGameAnswersChoice);
  useEffect(() => {
    if (choice) saveGameAnswersChoice(choice);
  }, [choice]);

  const choose = useCallback<GameAnswersController["choose"]>((instanceId, company, accepted) => {
    setChoice((current) => ({
      instanceId,
      answers: { ...answersIn(current, instanceId), [company]: accepted },
    }));
  }, []);

  const gameAnswers = useMemo<GameAnswersController>(
    () => ({ answersFor: (instanceId) => answersIn(choice, instanceId), choose }),
    [choice, choose],
  );

  const gameAiConsent = useMemo<GameAiConsent>(
    () => ({
      questionCompanies: () => agreedCompanies("gameQuestions"),
      answerCompanies: (instanceId) => {
        const answers = answersIn(choice, instanceId);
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
    [agreeAfterRefusal, agreedCompanies, choice],
  );

  return { gameAiConsent, gameAnswers };
}
