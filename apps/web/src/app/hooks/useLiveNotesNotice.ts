"use client";

import { useEffect, useMemo, useState } from "react";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import { readToldCompanies, saveToldCompanies, type ConsentCompany } from "../lib/ai-consent";

type Companies = readonly ConsentCompany[];
const NONE: Companies = [];

export function useLiveNotesNotice({
  roomId,
  hasLeft,
  session,
  currentUserId,
  companies,
  agreedCompanies,
  chosenCompanies,
}: {
  roomId: string;
  hasLeft: boolean;
  session: TranscriptSessionState;
  currentUserId: string;
  companies: Companies | null;
  agreedCompanies: Companies;
  chosenCompanies: Companies;
}): { isShown: boolean; companies: Companies; accept: () => void } {
  const [meeting, setMeeting] = useState({ roomId, told: NONE, inUse: NONE });
  const { told, inUse: lastInUse } =
    meeting.roomId === roomId && !hasLeft ? meeting : { told: NONE, inUse: NONE };
  const isOn = !hasLeft && companies !== null && companies.length > 0;
  const startedAt = session.startedAt ?? 0;
  const startedByMe = isOn && session.controller?.userId === currentUserId;
  const toldBefore = useMemo(
    () => (isOn ? readToldCompanies(roomId, startedAt) : NONE),
    [isOn, roomId, startedAt],
  );
  const known = [
    ...new Set([
      ...told,
      ...toldBefore,
      ...(startedByMe ? agreedCompanies : NONE),
      ...(told.length > 0 ? chosenCompanies : NONE),
    ]),
  ];
  const inUse = hasLeft ? NONE : companies ?? lastInUse;

  if (
    meeting.roomId !== roomId ||
    meeting.told.length !== known.length ||
    meeting.inUse.join() !== inUse.join()
  ) {
    setMeeting({ roomId, told: known, inUse });
  }

  useEffect(() => {
    if (isOn && told.length > 0) saveToldCompanies(roomId, startedAt, told);
  }, [isOn, roomId, startedAt, told]);

  return {
    isShown: inUse.some((company) => !known.includes(company)),
    companies: inUse,
    accept: () => setMeeting({ roomId, told: [...new Set([...known, ...inUse])], inUse }),
  };
}
