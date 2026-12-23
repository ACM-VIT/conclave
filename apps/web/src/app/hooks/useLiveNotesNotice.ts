"use client";

import { useEffect, useMemo, useState } from "react";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import {
  readToldCompanies,
  saveToldCompanies,
  type ConsentCompany,
  type ToldCompanies,
} from "../lib/ai-consent";
import type { AgreedNotes } from "./useMeetingTranscript";

type Companies = readonly ConsentCompany[];
type Meeting = ToldCompanies & { roomId: string; inUse: Companies };

const NONE: Companies = [];
const NOBODY_TOLD: ToldCompanies = { startedAt: 0, told: NONE, agreed: NONE };
const newMeeting = (roomId: string): Meeting => ({ ...NOBODY_TOLD, roomId, inUse: NONE });
const together = (...lists: Companies[]): Companies => [...new Set(lists.flat())];

export function useLiveNotesNotice({
  roomId,
  hasLeft,
  session,
  companies,
  agreedNotes,
  chosenCompanies,
}: {
  roomId: string;
  hasLeft: boolean;
  session: TranscriptSessionState;
  companies: Companies | null;
  agreedNotes: AgreedNotes | null;
  chosenCompanies: Companies;
}): { isShown: boolean; companies: Companies; accept: () => void } {
  const [meeting, setMeeting] = useState(() => newMeeting(roomId));
  const last = meeting.roomId === roomId && !hasLeft ? meeting : newMeeting(roomId);
  const isOn = !hasLeft && companies !== null && companies.length > 0;
  const startedAt = companies === null ? last.startedAt : session.startedAt ?? 0;
  const stored = useMemo(
    () => (isOn ? readToldCompanies(roomId, startedAt) : NOBODY_TOLD),
    [isOn, roomId, startedAt],
  );
  const agreed = together(
    last.startedAt === startedAt ? last.agreed : NONE,
    stored.agreed,
    agreedNotes?.notesStartedAt === startedAt ? agreedNotes.companies : NONE,
  );
  const knowsAboutNotes = last.told.length > 0 || agreed.length > 0;
  const told = together(last.told, stored.told, knowsAboutNotes ? chosenCompanies : NONE);
  const now: Meeting = hasLeft
    ? newMeeting(roomId)
    : { roomId, startedAt, told, agreed, inUse: companies ?? last.inUse };

  if (
    meeting.roomId !== now.roomId ||
    meeting.startedAt !== now.startedAt ||
    meeting.told.length !== now.told.length ||
    meeting.agreed.length !== now.agreed.length ||
    meeting.inUse.join() !== now.inUse.join()
  ) {
    setMeeting(now);
  }

  useEffect(() => {
    if (isOn && meeting.told.length + meeting.agreed.length > 0) saveToldCompanies(roomId, meeting);
  }, [isOn, meeting, roomId]);

  return {
    isShown: now.inUse.some(
      (company) => !now.told.includes(company) && !now.agreed.includes(company),
    ),
    companies: now.inUse,
    accept: () => setMeeting({ ...now, told: together(now.told, now.inUse) }),
  };
}
