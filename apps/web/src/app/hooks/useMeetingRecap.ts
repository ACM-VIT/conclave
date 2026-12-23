"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AssistantOutcome } from "./useMeetChat";

const RECAP_REQUEST =
  "@Conclave wrap up the meeting. Post a short recap: what we covered, decisions made, and action items with owners.";
const RECAP_SLOW_MS = 30_000;

const RECAP_PROBLEMS: Partial<Record<AssistantOutcome, string>> = {
  needs_key: "The recap needs an AI key. Add it in chat.",
  needs_approval: "Conclave needs your answer in chat.",
  failed: "The recap could not be posted.",
};

export const recapProblemText = (outcome: AssistantOutcome | null): string | null =>
  (outcome && RECAP_PROBLEMS[outcome]) ?? null;

type EndFlow =
  | { step: "idle" }
  | { step: "confirm"; outcome: AssistantOutcome | null }
  | { step: "posting"; isSlow: boolean };

type UseMeetingRecapOptions = {
  roomId: string;
  isJoined: boolean;
  askAssistant: (content: string) => Promise<AssistantOutcome>;
  canPost: boolean;
  endRoom?: () => Promise<boolean> | boolean;
};

export function useMeetingRecap({
  roomId,
  isJoined,
  askAssistant,
  canPost,
  endRoom,
}: UseMeetingRecapOptions) {
  const [endFlow, setEndFlow] = useState<EndFlow>({ step: "idle" });
  const requestRef = useRef<Promise<AssistantOutcome> | null>(null);
  const waitingRef = useRef<object | null>(null);

  const postRecap = useCallback((): Promise<AssistantOutcome> => {
    if (!canPost) return Promise.resolve("failed");
    if (requestRef.current) return requestRef.current;
    const request = askAssistant(RECAP_REQUEST).finally(() => {
      if (requestRef.current === request) requestRef.current = null;
    });
    requestRef.current = request;
    return request;
  }, [askAssistant, canPost]);

  const showQuestion = useCallback((outcome: AssistantOutcome | null) => {
    waitingRef.current = null;
    setEndFlow({ step: "confirm", outcome });
  }, []);
  const offerRecap = useCallback(() => showQuestion(null), [showQuestion]);
  const cancelEnd = useCallback(() => {
    waitingRef.current = null;
    setEndFlow({ step: "idle" });
  }, []);
  const endNow = useCallback(() => {
    cancelEnd();
    void endRoom?.();
  }, [cancelEnd, endRoom]);

  useEffect(
    () => () => {
      requestRef.current = null;
      cancelEnd();
    },
    [cancelEnd, isJoined, roomId],
  );

  const postRecapAndEnd = useCallback(async () => {
    const waiting = {};
    waitingRef.current = waiting;
    setEndFlow({ step: "posting", isSlow: false });
    const outcome = await postRecap();
    if (waitingRef.current !== waiting) return;
    if (outcome === "posted") endNow();
    else showQuestion(outcome);
  }, [endNow, postRecap, showQuestion]);

  useEffect(() => {
    if (endFlow.step !== "posting" || endFlow.isSlow) return;
    const timer = window.setTimeout(
      () => setEndFlow({ step: "posting", isSlow: true }),
      RECAP_SLOW_MS,
    );
    return () => window.clearTimeout(timer);
  }, [endFlow]);

  return {
    endStep: endFlow.step,
    recapOutcome: endFlow.step === "confirm" ? endFlow.outcome : null,
    isRecapSlow: endFlow.step === "posting" && endFlow.isSlow,
    postRecap,
    offerRecap,
    cancelEnd,
    endNow,
    postRecapAndEnd,
  };
}
