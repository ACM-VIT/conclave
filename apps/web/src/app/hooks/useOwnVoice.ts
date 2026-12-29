"use client";

import { OWN_VOICE_COMPANIES } from "@conclave/meeting-core/ai-consent";
import { useCallback, useEffect, useRef } from "react";
import { mayUseOwnVoice, ownVoiceSchema, type OwnVoice } from "../lib/own-voice";
import type { AiConsentController } from "./useAiConsent";

const AGREE_TIMEOUT_MS = 5_000;

export function useOwnVoice({
  voice,
  saveVoice,
  askAiUse,
  agreedCompanies,
}: {
  voice: OwnVoice | null;
  saveVoice: (voice: OwnVoice) => void;
} & Pick<AiConsentController, "askAiUse" | "agreedCompanies">) {
  const currentVoiceRef = useRef(voice);
  useEffect(() => {
    currentVoiceRef.current = voice;
  }, [voice]);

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
      signal: AbortSignal.timeout(AGREE_TIMEOUT_MS),
    }).catch(() => null);
    const allowed = response?.ok
      ? ownVoiceSchema.safeParse(await response.json().catch(() => null)).data
      : undefined;
    const current = currentVoiceRef.current;
    if (current?.token !== voice.token) {
      return current && mayUseOwnVoice(current) ? current : null;
    }
    if (!allowed) throw new Error("Could not turn your voice on. Try again.");
    saveVoice(allowed);
    return allowed;
  }, [agreedCompanies, askAiUse, saveVoice, voice]);

  const getOutgoingVoiceToken = useCallback(async (): Promise<string | undefined> => {
    if (!voice || (voice.wasAsked && !mayUseOwnVoice(voice))) return undefined;
    return (await allowOwnVoice().catch(() => null))?.token;
  }, [allowOwnVoice, voice]);

  return { allowOwnVoice, getOutgoingVoiceToken };
}
