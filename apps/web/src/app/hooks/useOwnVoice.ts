"use client";

import { OWN_VOICE_COMPANIES } from "@conclave/meeting-core/ai-consent";
import { useCallback } from "react";
import { mayUseOwnVoice, ownVoiceSchema, type OwnVoice } from "../lib/own-voice";
import type { AiConsentController } from "./useAiConsent";

export function useOwnVoice({
  voice,
  saveVoice,
  askAiUse,
  agreedCompanies,
}: {
  voice: OwnVoice | null;
  saveVoice: (voice: OwnVoice) => void;
} & Pick<AiConsentController, "askAiUse" | "agreedCompanies">) {
  const allowOwnVoice = useCallback(async (): Promise<OwnVoice | null> => {
    if (!voice || mayUseOwnVoice(voice)) return voice;
    const answer = await askAiUse("ownVoice", OWN_VOICE_COMPANIES);
    if (!answer) {
      if (answer === false) saveVoice({ ...voice, wasAsked: true });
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
  }, [agreedCompanies, askAiUse, saveVoice, voice]);

  const getOutgoingVoiceToken = useCallback(async (): Promise<string | undefined> => {
    if (!voice || (voice.wasAsked && !mayUseOwnVoice(voice))) return undefined;
    return (await allowOwnVoice().catch(() => null))?.token;
  }, [allowOwnVoice, voice]);

  return { allowOwnVoice, getOutgoingVoiceToken };
}
