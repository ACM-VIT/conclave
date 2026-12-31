"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { EarlyConnections, IntendedJoin } from "../lib/early-connection";
import type { JoinMode } from "../lib/types";
import { generateRoomCode } from "../lib/utils";

export const NAME_SETTLE_MS = 600;
const ACTIVITY = ["pointermove", "keydown", "focus"] as const;

type JoinAction = "new" | "join";

type JoinIntentOptions = {
  earlyConnections: EarlyConnections;
  joinMode: JoinMode;
  joiningAs: IntendedJoin["user"] | null;
  joinCode: string;
  isCodeSettled: boolean;
  isKnown: boolean;
  isBusy: boolean;
};

export function useJoinIntent({
  earlyConnections,
  joinMode,
  joiningAs,
  joinCode,
  isCodeSettled,
  isKnown,
  isBusy,
}: JoinIntentOptions) {
  const newMeetingRef = useRef<{ code: string; isUsed: boolean } | null>(null);
  const [hasTypedName, setHasTypedName] = useState(false);

  const newMeeting = () => {
    if (!newMeetingRef.current || newMeetingRef.current.isUsed) {
      newMeetingRef.current = { code: generateRoomCode(), isUsed: false };
    }
    return newMeetingRef.current;
  };

  const intendedJoin = (action: JoinAction): IntendedJoin | null => {
    const isNew = action === "new";
    const roomId = isNew ? newMeetingRef.current?.code : joinCode;
    if (!roomId || !joiningAs) return null;
    return { roomId, joinMode, user: joiningAs, isHost: isNew, createsMeeting: isNew };
  };

  const getReady = (action: JoinAction) => {
    if (isBusy) return;
    if (action === "new") newMeeting();
    const join = intendedJoin(action);
    if (join) earlyConnections.getReady(join);
  };

  const dropWhatNoClickWouldUse = useEffectEvent(() => {
    earlyConnections.keepOnly(
      [intendedJoin("new"), intendedJoin("join")].filter((join) => join !== null),
    );
  });
  const name = joiningAs?.name ?? "";
  const userId = joiningAs?.id;
  useEffect(() => {
    if (!isBusy) dropWhatNoClickWouldUse();
  }, [userId, name, joinCode, isBusy]);

  const likelyAction = (): JoinAction => (joinCode ? "join" : "new");

  const isNameSettling = useRef(false);
  const stayReady = useEffectEvent(() => {
    if (document.visibilityState !== "visible" || !isCodeSettled || isNameSettling.current) return;
    if (!earlyConnections.isHeld()) getReady(likelyAction());
  });
  useEffect(() => {
    if (!isKnown || isBusy) return;
    stayReady();
    const onActivity = () => stayReady();
    document.addEventListener("visibilitychange", onActivity);
    for (const event of ACTIVITY) window.addEventListener(event, onActivity, { passive: true });
    return () => {
      document.removeEventListener("visibilitychange", onActivity);
      for (const event of ACTIVITY) window.removeEventListener(event, onActivity);
    };
  }, [isKnown, isBusy, userId]);

  const codeSettled = useEffectEvent(() => getReady("join"));
  useEffect(() => {
    if (isKnown && joinCode && isCodeSettled && document.visibilityState === "visible") codeSettled();
  }, [isKnown, joinCode, isCodeSettled]);

  const nameSettled = useEffectEvent(() => getReady(likelyAction()));
  useEffect(() => {
    if (!hasTypedName || !name || isBusy) return;
    isNameSettling.current = true;
    const timer = setTimeout(() => {
      isNameSettling.current = false;
      nameSettled();
    }, NAME_SETTLE_MS);
    return () => {
      isNameSettling.current = false;
      clearTimeout(timer);
    };
  }, [hasTypedName, name, isBusy]);

  const nameTyped = () => setHasTypedName(true);

  const takeNewMeetingCode = () => {
    const meeting = newMeeting();
    meeting.isUsed = true;
    return meeting.code;
  };

  const handlersFor = (action: JoinAction) => ({
    onPointerEnter: () => getReady(action),
    onPointerDown: () => getReady(action),
    onFocus: () => getReady(action),
  });

  return { handlersFor, nameTyped, takeNewMeetingCode };
}
