"use client";

import type { GameAiConsent } from "@conclave/apps-sdk";
import { aiConsentRefusalSchema } from "@conclave/meeting-core/ai-consent";
import { useMemo } from "react";
import type { AiConsentController } from "./useAiConsent";

export function useGameAiConsent({
  agreedCompanies,
  agreeAfterRefusal,
}: Pick<AiConsentController, "agreedCompanies" | "agreeAfterRefusal">): GameAiConsent {
  return useMemo(
    () => ({
      agreedCompanies,
      agreeToStart: async (response, sentCompanies, signal) => {
        const refusal = aiConsentRefusalSchema.safeParse(response).data;
        if (!refusal) return "not_asked";
        return (await agreeAfterRefusal("gameQuestions", refusal, sentCompanies, signal))
          ? "agreed"
          : "declined";
      },
    }),
    [agreeAfterRefusal, agreedCompanies],
  );
}
