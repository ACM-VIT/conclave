"use client";

import { useGame } from "@conclave/apps-sdk";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AiConsentController } from "../../hooks/useAiConsent";
import type { ConsentCompany } from "../../lib/ai-consent";

const CLOCK_PHASES = ["ready", "prompt", "fuse"];
const PlaysWithoutAiContext = createContext(false);

export const usePlaysWithoutAi = (): boolean => useContext(PlaysWithoutAiContext);

export default function GameAnswersConsent({
  request,
  askAiUse,
  children,
}: Pick<AiConsentController, "request" | "askAiUse"> & { children: ReactNode }) {
  const { publicState: game, userId, isReadOnly } = useGame();
  const [asking, setAsking] = useState<ConsentCompany | null>(null);
  const [answers, setAnswers] = useState<Partial<Record<ConsentCompany, boolean>>>({});

  const isJoiningNext = game?.pendingJoiners.some(({ id }) => id === userId) ?? false;
  const isPlaying = isJoiningNext || (game?.players.some(({ id }) => id === userId) ?? false);
  const company = (!isReadOnly && isPlaying && !game?.finished && game?.answersGoTo) || null;
  const answer = company ? answers[company] : undefined;
  const isClockRunning = !isJoiningNext && CLOCK_PHASES.includes(game?.phase ?? "");
  const canAsk = answer === undefined && !request && !isClockRunning;
  const next = canAsk || asking === company ? company : null;
  if (asking !== next) setAsking(next);
  if ((!game || game.finished) && Object.keys(answers).length > 0) setAnswers({});

  useEffect(() => {
    if (!asking) return;
    const question = new AbortController();
    void askAiUse("gameAnswers", [asking], question.signal).then((given) => {
      if (question.signal.aborted) return;
      setAsking(null);
      if (given !== null) setAnswers((current) => ({ ...current, [asking]: given }));
    });
    return () => question.abort();
  }, [asking, askAiUse]);

  return (
    <PlaysWithoutAiContext value={answer === false}>{children}</PlaysWithoutAiContext>
  );
}
