"use client";

import { useGame } from "@conclave/apps-sdk";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AiConsentController } from "../../hooks/useAiConsent";
import type { GameAnswersController } from "../../hooks/useGameAiConsent";
import type { ConsentCompany } from "../../lib/ai-consent";

const CLOCK_PHASES = ["ready", "prompt", "fuse"];
const PlaysWithoutAiContext = createContext(false);

export const usePlaysWithoutAi = (): boolean => useContext(PlaysWithoutAiContext);

export default function GameAnswersConsent({
  request,
  askAiUse,
  answersFor,
  choose,
  children,
}: Pick<AiConsentController, "request" | "askAiUse"> &
  GameAnswersController & { children: ReactNode }) {
  const { publicState: game, userId, isReadOnly } = useGame();
  const [asking, setAsking] = useState<ConsentCompany | null>(null);
  const instanceId = game?.instanceId ?? "";

  const isJoiningNext = game?.pendingJoiners.some(({ id }) => id === userId) ?? false;
  const isPlaying = isJoiningNext || (game?.players.some(({ id }) => id === userId) ?? false);
  const company = (!isReadOnly && isPlaying && !game?.finished && game?.answersGoTo) || null;
  const answer = company ? answersFor(instanceId)[company] : undefined;
  const isClockRunning = !isJoiningNext && CLOCK_PHASES.includes(game?.phase ?? "");
  const isSheetFree = !request || asking === company;
  const next = answer === undefined && !isClockRunning && isSheetFree ? company : null;
  if (asking !== next) setAsking(next);

  useEffect(() => {
    if (!asking) return;
    const question = new AbortController();
    void askAiUse("gameAnswers", [asking], question.signal).then((accepted) => {
      if (question.signal.aborted) return;
      setAsking(null);
      if (accepted !== null) choose(instanceId, asking, accepted);
    });
    return () => question.abort();
  }, [asking, askAiUse, choose, instanceId]);

  return (
    <PlaysWithoutAiContext value={answer === false}>{children}</PlaysWithoutAiContext>
  );
}
