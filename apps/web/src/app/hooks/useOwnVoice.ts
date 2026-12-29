"use client";

import { OWN_VOICE_COMPANIES } from "@conclave/meeting-core/ai-consent";
import { useCallback } from "react";
import { mayUseOwnVoice, ownVoiceSchema, type OwnVoice } from "../lib/own-voice";
import type { AiConsentController } from "./useAiConsent";

export function useOwnVoice({
  voice,
  saveVoice,
  confirmAiUse,
  agreedCompanies,
}: {
  voice: OwnVoice | null;
  saveVoice: (voice: OwnVoice) => void;
} & Pick<AiConsentController, "confirmAiUse" | "agreedCompanies">) {
  const allowOwnVoice = useCallback(async (): Promise<OwnVoice | null> => {
    if (!voice || mayUseOwnVoice(voice)) return voice;
    if (!(await confirmAiUse("ownVoice", OWN_VOICE_COMPANIES))) {
      saveVoice({ ...voice, wasAsked: true });
      return null;
    }
    const response = await fetch("/api/tts/voices/agree", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: voice.token, agreedCompanies: agreedCompanies("ownVoice") }),
    });
    const allowed = ownVoiceSchema.safeParse(await response.json().catch(() => null)).data;
    if (!response.ok || !allowed) throw new Error("Could not turn your voice on. Try again.");
    saveVoice(allowed);
    return allowed;
  }, [agreedCompanies, confirmAiUse, saveVoice, voice]);

  const getOutgoingVoiceToken = useCallback(async (): Promise<string | undefined> => {
    if (!voice || (voice.wasAsked && !mayUseOwnVoice(voice))) return undefined;
    return (await allowOwnVoice().catch(() => null))?.token;
  }, [allowOwnVoice, voice]);

  return { allowOwnVoice, getOutgoingVoiceToken };
}
