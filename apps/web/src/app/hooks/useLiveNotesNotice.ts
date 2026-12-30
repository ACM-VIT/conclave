"use client";

import { useEffect, useMemo, useState } from "react";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import {
  pickedNotesCompanies,
  readToldCompanies,
  saveToldCompanies,
  type ConsentCompany,
  type ToldCompanies,
} from "../lib/ai-consent";
import type { AgreedNotes } from "./useMeetingTranscript";
import type { RoomAiController } from "./useRoomAi";

type Companies = readonly ConsentCompany[];
type Meeting = ToldCompanies & {
  roomId: string;
  picked: Companies;
  inUse: Companies;
  knowsNotes: boolean;
};

const NONE: Companies = [];
const NOBODY_TOLD: ToldCompanies = { startedAt: 0, told: NONE, agreed: NONE };
const newMeeting = (roomId: string): Meeting => ({
  ...NOBODY_TOLD,
  roomId,
  picked: NONE,
  inUse: NONE,
  knowsNotes: false,
});
const together = (...lists: Companies[]): Companies => [...new Set(lists.flat())];

export function useLiveNotesNotice({
  roomId,
  hasLeft,
  session,
  companies,
  agreedNotes,
  selectedCompanies,
  onOwnChange,
}: {
  roomId: string;
  hasLeft: boolean;
  session: TranscriptSessionState;
  companies: Companies | null;
  agreedNotes: AgreedNotes | null;
  selectedCompanies: Companies | null;
  onOwnChange: RoomAiController["onOwnChange"];
}): { isShown: boolean; companies: Companies; accept: () => void } {
  const [meeting, setMeeting] = useState(() => newMeeting(roomId));
  const last = meeting.roomId === roomId && !hasLeft ? meeting : newMeeting(roomId);
  const isOn = !hasLeft && companies !== null && companies.length > 0;
  const startedAt = companies === null ? last.startedAt : session.startedAt ?? 0;
  const stored = useMemo(
    () => (isOn ? readToldCompanies(roomId, startedAt) : NOBODY_TOLD),
    [isOn, roomId, startedAt],
  );
  const isSameNotes = last.startedAt === startedAt;
  const agreed = together(
    isSameNotes ? last.agreed : NONE,
    stored.agreed,
    agreedNotes?.notesStartedAt === startedAt ? agreedNotes.companies : NONE,
  );
  const told = together(last.told, stored.told);
  const picked = isSameNotes
    ? last.picked.filter((company) => selectedCompanies?.includes(company) ?? true)
    : NONE;
  const inUse = hasLeft ? NONE : companies ?? last.inUse;
  const isShown = inUse.some((company) => !together(told, agreed, picked).includes(company));
  const knowsNotes = (isSameNotes && last.knowsNotes) || (isOn && !isShown);
  const now: Meeting = hasLeft
    ? newMeeting(roomId)
    : { roomId, startedAt, told, agreed, picked, inUse, knowsNotes };

  if (
    meeting.roomId !== now.roomId ||
    meeting.startedAt !== now.startedAt ||
    meeting.told.length !== now.told.length ||
    meeting.agreed.length !== now.agreed.length ||
    meeting.picked.length !== now.picked.length ||
    meeting.inUse.join() !== now.inUse.join() ||
    meeting.knowsNotes !== now.knowsNotes
  ) {
    setMeeting(now);
  }

  useEffect(() => {
    if (isOn && meeting.told.length + meeting.agreed.length > 0) saveToldCompanies(roomId, meeting);
  }, [isOn, meeting, roomId]);

  const canPick = isOn && knowsNotes;
  const { transcriptModel, qaModel } = session;
  useEffect(() => {
    if (!canPick) return;
    return onOwnChange((change) =>
      setMeeting((current) => {
        if (current.startedAt !== startedAt) return current;
        const added = pickedNotesCompanies({ transcriptModel, qaModel }, change);
        return { ...current, picked: together(current.picked, added) };
      }),
    );
  }, [canPick, onOwnChange, qaModel, startedAt, transcriptModel]);

  return {
    isShown,
    companies: now.inUse,
    accept: () => setMeeting({ ...now, told: together(now.told, now.inUse) }),
  };
}
