"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CONCLAVE_ASSISTANT_USER_ID,
  type AssistantChatMessage,
} from "../lib/conclave-assistant";
import type { ChatMessage } from "../lib/types";

const RECAP_REQUEST =
  "@Conclave wrap up the meeting. Post a short recap: what we covered, decisions made, and action items with owners.";
const RECAP_WAIT_MS = 30_000;

type UseMeetingRecapOptions = {
  sendChat: (content: string) => Promise<boolean>;
  canPost: boolean;
  chatMessages: ChatMessage[];
  endRoom?: () => Promise<boolean> | boolean;
};

export function useMeetingRecap({
  sendChat,
  canPost,
  chatMessages,
  endRoom,
}: UseMeetingRecapOptions) {
  const [endStep, setEndStep] = useState<"idle" | "confirm" | "posting">(
    "idle",
  );
  const requestedAtRef = useRef(0);

  const postRecap = useCallback(
    async (): Promise<boolean> => canPost && (await sendChat(RECAP_REQUEST)),
    [canPost, sendChat],
  );

  const offerRecap = useCallback(() => setEndStep("confirm"), []);
  const cancelEnd = useCallback(() => setEndStep("idle"), []);
  const endNow = useCallback(() => {
    setEndStep("idle");
    void endRoom?.();
  }, [endRoom]);

  const postRecapAndEnd = useCallback(async () => {
    requestedAtRef.current = Date.now();
    if (!canPost) {
      endNow();
      return;
    }
    if (await postRecap()) setEndStep("posting");
  }, [canPost, endNow, postRecap]);

  useEffect(() => {
    if (endStep !== "posting") return;
    const requestedAt = requestedAtRef.current;
    const settled = chatMessages.some((message) => {
      if (message.userId !== CONCLAVE_ASSISTANT_USER_ID) return false;
      if (message.timestamp < requestedAt) return false;
      const status = (message as AssistantChatMessage).assistantStatus;
      return status === "done" || status === "error";
    });
    if (settled) endNow();
  }, [chatMessages, endNow, endStep]);

  useEffect(() => {
    if (endStep !== "posting") return;
    const timer = window.setTimeout(endNow, RECAP_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [endNow, endStep]);

  return {
    endStep,
    postRecap,
    offerRecap,
    cancelEnd,
    endNow,
    postRecapAndEnd,
  };
}
