"use client";

import { useEffect, useMemo, useState } from "react";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import { readToldCompanies, saveToldCompanies, type ConsentCompany } from "../lib/ai-consent";

const NONE: readonly ConsentCompany[] = [];

export function useLiveNotesNotice({
  roomId,
  hasLeft,
  session,
  currentUserId,
  companies,
  agreedCompanies,
}: {
  roomId: string;
  hasLeft: boolean;
  session: TranscriptSessionState;
  currentUserId: string;
  companies: readonly ConsentCompany[] | null;
  agreedCompanies: readonly ConsentCompany[];
}): { isShown: boolean; accept: () => void } {
  const [told, setTold] = useState<{ roomId: string; companies: readonly ConsentCompany[] } | null>(null);
  const isLive = session.status === "live" && !hasLeft;
  const startedAt = session.startedAt ?? 0;
  const startedByMe = session.controller?.userId === currentUserId;
  const toldHere = told?.roomId === roomId ? told.companies : NONE;
  const toldBefore = useMemo(
    () => (isLive ? readToldCompanies(roomId, startedAt) : NONE),
    [isLive, roomId, startedAt],
  );
  const known = [...new Set([...toldHere, ...toldBefore, ...(startedByMe ? agreedCompanies : NONE)])];

  if (told !== null && (hasLeft || told.roomId !== roomId)) setTold(null);
  else if (isLive && known.length > toldHere.length) setTold({ roomId, companies: known });

  useEffect(() => {
    if (isLive && toldHere.length > 0) saveToldCompanies(roomId, startedAt, toldHere);
  }, [isLive, roomId, startedAt, toldHere]);

  return {
    isShown: isLive && companies !== null && companies.some((company) => !known.includes(company)),
    accept: () => setTold({ roomId, companies: [...new Set([...known, ...(companies ?? NONE)])] }),
  };
}
