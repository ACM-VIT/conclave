"use client";

import { voiceAssistantSession } from "@conclave/meeting-core/voice-assistant";
import { useCallback, useEffect, useState } from "react";
import { readToldAssistants, saveToldAssistants } from "../lib/ai-consent";

export function useVoiceAssistantNotice(
  participants: ReadonlyMap<string, unknown>,
  ownSession: string | null,
): { isShown: boolean; accept: () => void } {
  const [told, setTold] = useState(() => new Set(readToldAssistants()));
  const inCall = [...participants.keys()].flatMap((userId) => voiceAssistantSession(userId) ?? []);

  const remember = useCallback((sessions: readonly string[]) => {
    setTold((current) => new Set([...current, ...sessions]));
    saveToldAssistants([...new Set([...readToldAssistants(), ...sessions])]);
  }, []);

  useEffect(() => {
    if (ownSession) remember([ownSession]);
  }, [ownSession, remember]);

  return {
    isShown: inCall.some((session) => session !== ownSession && !told.has(session)),
    accept: () => remember(inCall),
  };
}
