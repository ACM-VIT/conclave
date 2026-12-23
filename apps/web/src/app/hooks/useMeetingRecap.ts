"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AssistantChatMessage } from "../lib/conclave-assistant";
import type { ChatMessage } from "../lib/types";

const RECAP_REQUEST =
  "@Conclave wrap up the meeting. Post a short recap: what we covered, decisions made, and action items with owners.";
const RECAP_WAIT_MS = 30_000;

type EndFlow =
  | { step: "idle" | "confirm" | "requesting" }
  | { step: "posting"; answerId: string };

type UseMeetingRecapOptions = {
  roomId: string;
  isJoined: boolean;
  askAssistant: (content: string) => Promise<string | null>;
  canPost: boolean;
  chatMessages: ChatMessage[];
  endRoom?: () => Promise<boolean> | boolean;
};

export function useMeetingRecap({
  roomId,
  isJoined,
  askAssistant,
  canPost,
  chatMessages,
  endRoom,
}: UseMeetingRecapOptions) {
  const [endFlow, setEndFlow] = useState<EndFlow>({ step: "idle" });
  const requestRef = useRef<Promise<string | null> | null>(null);

  const requestRecap = useCallback((): Promise<string | null> => {
    if (!canPost) return Promise.resolve(null);
    requestRef.current ??= askAssistant(RECAP_REQUEST).finally(() => {
      requestRef.current = null;
    });
    return requestRef.current;
  }, [askAssistant, canPost]);

  const postRecap = useCallback(
    async (): Promise<boolean> => (await requestRecap()) !== null,
    [requestRecap],
  );

  const offerRecap = useCallback(() => setEndFlow({ step: "confirm" }), []);
  const cancelEnd = useCallback(() => setEndFlow({ step: "idle" }), []);
  useEffect(() => cancelEnd, [cancelEnd, isJoined, roomId]);
  const endNow = useCallback(() => {
    setEndFlow({ step: "idle" });
    void endRoom?.();
  }, [endRoom]);

  const postRecapAndEnd = useCallback(async () => {
    if (!canPost) {
      endNow();
      return;
    }
    setEndFlow({ step: "requesting" });
    const answerId = await requestRecap();
    setEndFlow((current) => {
      if (current.step !== "requesting") return current;
      return answerId === null
        ? { step: "confirm" }
        : { step: "posting", answerId };
    });
  }, [canPost, endNow, requestRecap]);

  useEffect(() => {
    if (endFlow.step !== "posting") return;
    const answer: AssistantChatMessage | undefined = chatMessages.find(
      (message) => message.id === endFlow.answerId,
    );
    if (
      answer?.assistantStatus === "done" ||
      answer?.assistantStatus === "error"
    ) {
      endNow();
    }
  }, [chatMessages, endFlow, endNow]);

  useEffect(() => {
    if (endFlow.step !== "posting") return;
    const timer = window.setTimeout(endNow, RECAP_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [endFlow, endNow]);

  return {
    endStep: endFlow.step,
    postRecap,
    offerRecap,
    cancelEnd,
    endNow,
    postRecapAndEnd,
  };
}
