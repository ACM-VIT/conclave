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
  type AiConsent,
  type AiUse,
  type ConsentCompany,
} from "../lib/ai-consent";

export interface AiConsentRequest {
  use: AiUse;
  companies: readonly ConsentCompany[];
}

type OpenAiConsentRequest = AiConsentRequest & {
  resolve: (accepted: boolean) => void;
  answered: Promise<boolean>;
  waiting: number;
};

export type ConfirmAiUse = (
  use: AiUse,
  companiesInUse: (room: RoomAiState) => ConsentCompany[],
  signal?: AbortSignal,
) => Promise<boolean>;

export type AgreeAfterRefusal = (
  use: AiUse,
  refusal: AiConsentRefusal,
  sentCompanies: readonly ConsentCompany[],
  signal?: AbortSignal,
) => Promise<boolean>;

export interface AiConsentController {
  request: AiConsentRequest | null;
  answer: (accepted: boolean) => void;
  confirmAiUse: ConfirmAiUse;
  agreedCompanies: (use: AiUse) => ConsentCompany[];
  agreeAfterRefusal: AgreeAfterRefusal;
  agreed: AiConsent;
}

const NOTHING_AGREED = noAiConsent();

export function useAiConsent(
  inMeeting: boolean,
  loadRoomAi: () => Promise<RoomAiState | null>,
): AiConsentController {
  const [request, setRequest] = useState<AiConsentRequest | null>(null);
  const openRef = useRef<OpenAiConsentRequest | null>(null);
  const [agreed, setAgreed] = useState(NOTHING_AGREED);
  const acceptedRef = useRef(noAiConsent());
  if (!inMeeting && agreed !== NOTHING_AGREED) setAgreed(NOTHING_AGREED);

  const answer = useCallback((accepted: boolean) => {
    const open = openRef.current;
    openRef.current = null;
    setRequest(null);
    open?.resolve(accepted);
  }, []);

  const agreedCompanies = useCallback(
    (use: AiUse) => companiesAgreedFor(use, acceptedRef.current, readAiConsent()),
    [],
  );

  const remember = useCallback((use: AiUse, companies: readonly ConsentCompany[]) => {
    acceptedRef.current = withAiConsent(acceptedRef.current, use, companies);
    setAgreed((current) => ({ ...current, [use]: companies }));
    saveAiConsent(use, companies);
  }, []);

  const openSheet = useCallback(
    (use: AiUse, companies: readonly ConsentCompany[]) => {
      const open = openRef.current;
      if (open?.use === use && !aiConsentRefusal(companies, open.companies)) return open;
      answer(false);
      let resolve!: (accepted: boolean) => void;
      const answered = new Promise<boolean>((settle) => {
        resolve = settle;
      }).then((accepted) => {
        if (accepted) remember(use, companies);
        return accepted;
      });
      const sheet = { use, companies, resolve, answered, waiting: 0 };
      openRef.current = sheet;
      setRequest({ use, companies });
      return sheet;
    },
    [answer, remember],
  );

  const confirmCompanies = useCallback(
    async (use: AiUse, companies: readonly ConsentCompany[], signal?: AbortSignal) => {
      if (signal?.aborted) return false;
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
          if (sheet.waiting === 0 && openRef.current === sheet) answer(false);
        },
        { once: true },
      );
      return (await sheet.answered) && !signal?.aborted;
    },
    [agreedCompanies, answer, openSheet, remember],
  );

  const confirmAiUse = useCallback<ConfirmAiUse>(
    async (use, companiesInUse, signal) => {
      const room = await loadRoomAi();
      return room !== null && confirmCompanies(use, companiesInUse(room), signal);
    },
    [confirmCompanies, loadRoomAi],
  );

  const agreeAfterRefusal = useCallback<AgreeAfterRefusal>(
    async (use, { companies }, sentCompanies, signal) => {
      if (!aiConsentRefusal(companies, sentCompanies)) {
        throw new Error("Conclave AI could not check what you agreed to. Please try again.");
      }
      return confirmCompanies(use, companies, signal);
    },
    [confirmCompanies],
  );

  useEffect(() => {
    if (!inMeeting) answer(false);
  }, [answer, inMeeting]);
  useEffect(
    () => () => {
      openRef.current?.resolve(false);
      openRef.current = null;
    },
    [],
  );

  return { request, answer, confirmAiUse, agreedCompanies, agreeAfterRefusal, agreed };
}
