"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";

const storageKey = (roomId: string) => `conclave:live-notes-told:${roomId}`;

const readTold = (roomId: string): string | null => {
  try {
    return window.sessionStorage.getItem(storageKey(roomId));
  } catch {
    return null;
  }
};

const saveTold = (roomId: string, startedAt: string): void => {
  try {
    window.sessionStorage.setItem(storageKey(roomId), startedAt);
  } catch {}
};

export function useLiveNotesNotice({
  roomId,
  hasLeft,
  session,
  currentUserId,
}: {
  roomId: string;
  hasLeft: boolean;
  session: TranscriptSessionState;
  currentUserId: string;
}): { isShown: boolean; accept: () => void } {
  const [toldInRoom, setToldInRoom] = useState<string | null>(null);
  const isLive = session.status === "live" && !hasLeft;
  const startedAt = String(session.startedAt ?? 0);
  const startedByMe = session.controller?.userId === currentUserId;
  const toldBefore = useMemo(
    () => isLive && readTold(roomId) === startedAt,
    [isLive, roomId, startedAt],
  );
  const isTold = toldInRoom === roomId;

  if (toldInRoom !== null && (hasLeft || !isTold)) setToldInRoom(null);
  else if (isLive && !isTold && (startedByMe || toldBefore)) setToldInRoom(roomId);

  useEffect(() => {
    if (isLive && isTold) saveTold(roomId, startedAt);
  }, [isLive, isTold, roomId, startedAt]);

  const accept = useCallback(() => setToldInRoom(roomId), [roomId]);
  return { isShown: isLive && !isTold && !startedByMe && !toldBefore, accept };
}
