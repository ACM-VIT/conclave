"use client";

import { voiceAssistantSession } from "@conclave/meeting-core/voice-assistant";
import { useEffect, useState } from "react";
import { readToldAssistants, saveToldAssistants } from "../lib/ai-consent";

export function useVoiceAssistantNotice(
  participants: ReadonlyMap<string, unknown>,
  ownSession: string | null,
): { isShown: boolean; accept: () => void } {
  const [told, setTold] = useState(readToldAssistants);
  const inCall = [...participants.keys()].flatMap((userId) => voiceAssistantSession(userId) ?? []);

  useEffect(() => {
    if (ownSession) saveToldAssistants([...readToldAssistants(), ownSession]);
  }, [ownSession]);

  return {
    isShown: inCall.some((session) => session !== ownSession && !told.includes(session)),
    accept: () => {
      setTold([...told, ...inCall]);
      saveToldAssistants([...readToldAssistants(), ...inCall]);
    },
  };
}
