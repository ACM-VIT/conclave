"use client";

import { useEffect, useState } from "react";

export type PollDraft = {
  question: string;
  options: string[];
  allowMultiple: boolean;
};

export function useMeetingDrafts(isJoined: boolean) {
  const [pollDraft, setPollDraft] = useState<PollDraft | null>(null);
  const [questionDraft, setQuestionDraft] = useState("");

  useEffect(() => {
    if (isJoined) return;
    setPollDraft(null);
    setQuestionDraft("");
  }, [isJoined]);

  return { pollDraft, setPollDraft, questionDraft, setQuestionDraft };
}
