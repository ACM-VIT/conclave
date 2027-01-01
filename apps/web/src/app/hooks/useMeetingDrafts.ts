"use client";

import { useEffect, useState } from "react";
import { useConnectionRequest } from "./useConnectionRequest";

export type PollDraft = {
  question: string;
  options: string[];
  allowMultiple: boolean;
};

export function useMeetingDrafts({
  isJoined,
  pollsConnection,
  qaConnection,
}: {
  isJoined: boolean;
  pollsConnection?: unknown;
  qaConnection?: unknown;
}) {
  const [pollDraft, setPollDraft] = useState<PollDraft | null>(null);
  const launchingPoll = useConnectionRequest(pollsConnection);
  const [questionDraft, setQuestionDraft] = useState("");
  const askingQuestion = useConnectionRequest(qaConnection);

  useEffect(() => {
    if (isJoined) return;
    setPollDraft(null);
    setQuestionDraft("");
  }, [isJoined]);

  return { pollDraft, setPollDraft, launchingPoll, questionDraft, setQuestionDraft, askingQuestion };
}
