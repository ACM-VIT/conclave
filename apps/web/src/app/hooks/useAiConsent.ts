"use client";

import type { RoomAiState } from "@conclave/ai/room";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  noAiConsent,
  readAiConsent,
  saveAiConsent,
  withAiConsent,
  type AiUse,
  type ConsentCompany,
} from "../lib/ai-consent";

export interface AiConsentRequest {
  use: AiUse;
  companies: ConsentCompany[];
}

export type ConfirmAiUse = (
  use: AiUse,
  companiesInUse: (room: RoomAiState) => ConsentCompany[],
  signal?: AbortSignal,
) => Promise<boolean>;

export interface AiConsentController {
  request: AiConsentRequest | null;
  answer: (accepted: boolean) => void;
  confirmAiUse: ConfirmAiUse;
}

export function useAiConsent(
  inMeeting: boolean,
  loadRoomAi: () => Promise<RoomAiState | null>,
): AiConsentController {
  const [request, setRequest] = useState<AiConsentRequest | null>(null);
  const answerRef = useRef<((accepted: boolean) => void) | null>(null);
  const acceptedHereRef = useRef(noAiConsent());

  const answer = useCallback((accepted: boolean) => {
    const resolve = answerRef.current;
    answerRef.current = null;
    setRequest(null);
    resolve?.(accepted);
  }, []);

  const hasAccepted = useCallback(
    (use: AiUse, companies: readonly ConsentCompany[]) => {
      const accepted = [...acceptedHereRef.current[use], ...readAiConsent()[use]];
      return companies.every((company) => accepted.includes(company));
    },
    [],
  );

  const confirmAiUse = useCallback<ConfirmAiUse>(
    async (use, companiesInUse, signal) => {
      while (!signal?.aborted) {
        const room = await loadRoomAi();
        if (!room || signal?.aborted) return false;
        const companies = companiesInUse(room);
        if (hasAccepted(use, companies)) return true;
        answer(false);
        const accepted = await new Promise<boolean>((resolve) => {
          answerRef.current = resolve;
          setRequest({ use, companies });
          signal?.addEventListener(
            "abort",
            () => {
              if (answerRef.current === resolve) answer(false);
            },
            { once: true },
          );
        });
        if (!accepted) return false;
        acceptedHereRef.current = withAiConsent(acceptedHereRef.current, use, companies);
        saveAiConsent(use, companies);
      }
      return false;
    },
    [answer, hasAccepted, loadRoomAi],
  );

  useEffect(() => {
    if (!inMeeting) answer(false);
  }, [answer, inMeeting]);
  useEffect(
    () => () => {
      answerRef.current?.(false);
      answerRef.current = null;
    },
    [],
  );

  return { request, answer, confirmAiUse };
}
