"use client";

import type { RoomAiState } from "@conclave/ai/room";
import { aiConsentRefusal, type AiConsentRefusal } from "@conclave/meeting-core/ai-consent";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  companiesAgreedFor,
  noAiConsent,
  readAiConsent,
  saveAiConsent,
  withAiConsent,
  type AiUse,
  type ConsentCompany,
} from "../lib/ai-consent";

export interface AiConsentRequest {
  use: AiUse;
  companies: readonly ConsentCompany[];
}

type ConsentAnswer = boolean | null;

type OpenAiConsentRequest = AiConsentRequest & {
  resolve: (answer: ConsentAnswer) => void;
  answered: Promise<ConsentAnswer>;
  waiting: number;
};

export type ConfirmAiUse = (
  use: AiUse,
  companies: readonly ConsentCompany[] | ((room: RoomAiState) => ConsentCompany[]),
  signal?: AbortSignal,
) => Promise<boolean>;

export type AskAiUse = (
  use: AiUse,
  companies: readonly ConsentCompany[],
  signal?: AbortSignal,
) => Promise<ConsentAnswer>;

export type AgreeAfterRefusal = (
  use: AiUse,
  refusal: AiConsentRefusal,
  sentCompanies: readonly ConsentCompany[],
  signal?: AbortSignal,
) => Promise<boolean>;

export interface AiConsentController {
  request: AiConsentRequest | null;
  answer: (accepted: boolean) => void;
  askAiUse: AskAiUse;
  confirmAiUse: ConfirmAiUse;
  agreedCompanies: (use: AiUse) => ConsentCompany[];
  agreeAfterRefusal: AgreeAfterRefusal;
}

export function useAiConsent(
  inMeeting: boolean,
  loadRoomAi: () => Promise<RoomAiState | null>,
): AiConsentController {
  const [request, setRequest] = useState<AiConsentRequest | null>(null);
  const openRef = useRef<OpenAiConsentRequest | null>(null);
  const acceptedRef = useRef(noAiConsent());

  const closeSheet = useCallback((answered: ConsentAnswer) => {
    const open = openRef.current;
    openRef.current = null;
    setRequest(null);
    open?.resolve(answered);
  }, []);

  const agreedCompanies = useCallback(
    (use: AiUse) => companiesAgreedFor(use, acceptedRef.current, readAiConsent()),
    [],
  );

  const remember = useCallback((use: AiUse, companies: readonly ConsentCompany[]) => {
    acceptedRef.current = withAiConsent(acceptedRef.current, use, companies);
    saveAiConsent(use, companies);
  }, []);

  const openSheet = useCallback(
    (use: AiUse, companies: readonly ConsentCompany[]) => {
      const open = openRef.current;
      if (open?.use === use && !aiConsentRefusal(companies, open.companies)) return open;
      closeSheet(null);
      let resolve!: (answer: ConsentAnswer) => void;
      const answered = new Promise<ConsentAnswer>((settle) => {
        resolve = settle;
      }).then((answer) => {
        if (answer) remember(use, companies);
        return answer;
      });
      const sheet = { use, companies, resolve, answered, waiting: 0 };
      openRef.current = sheet;
      setRequest({ use, companies });
      return sheet;
    },
    [closeSheet, remember],
  );

  const askAiUse = useCallback<AskAiUse>(
    async (use, companies, signal) => {
      if (signal?.aborted) return null;
      if (!aiConsentRefusal(companies, agreedCompanies(use))) {
        remember(use, companies);
        return true;
      }
      const sheet = openSheet(use, companies);
      sheet.waiting += 1;
      signal?.addEventListener(
        "abort",
        () => {
          sheet.waiting -= 1;
          if (sheet.waiting === 0 && openRef.current === sheet) closeSheet(null);
        },
        { once: true },
      );
      const answer = await sheet.answered;
      return signal?.aborted ? null : answer;
    },
    [agreedCompanies, closeSheet, openSheet, remember],
  );

  const confirmAiUse = useCallback<ConfirmAiUse>(
    async (use, companies, signal) => {
      if (typeof companies !== "function") {
        return (await askAiUse(use, companies, signal)) === true;
      }
      const room = await loadRoomAi();
      return room !== null && (await askAiUse(use, companies(room), signal)) === true;
    },
    [askAiUse, loadRoomAi],
  );

  const agreeAfterRefusal = useCallback<AgreeAfterRefusal>(
    async (use, { companies }, sentCompanies, signal) => {
      if (!aiConsentRefusal(companies, sentCompanies)) {
        throw new Error("Conclave AI could not check what you agreed to. Please try again.");
      }
      return (await askAiUse(use, companies, signal)) === true;
    },
    [askAiUse],
  );

  useEffect(() => {
    if (!inMeeting) closeSheet(null);
  }, [closeSheet, inMeeting]);
  useEffect(
    () => () => {
      openRef.current?.resolve(null);
      openRef.current = null;
    },
    [],
  );

  return {
    request,
    answer: closeSheet,
    askAiUse,
    confirmAiUse,
    agreedCompanies,
    agreeAfterRefusal,
  };
}
