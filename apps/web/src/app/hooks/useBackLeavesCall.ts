"use client";

import { useEffect, useEffectEvent } from "react";

const CALL_ENTRY = "conclaveCall";

const isCallEntry = (state: unknown): boolean =>
  typeof state === "object" && state !== null && CALL_ENTRY in state;

interface UseBackLeavesCallOptions {
  isInCall: boolean;
  hasEnded: boolean;
  onLeave: () => void;
}

export function useBackLeavesCall({
  isInCall,
  hasEnded,
  onLeave,
}: UseBackLeavesCallOptions) {
  const leave = useEffectEvent(onLeave);

  useEffect(() => {
    if (!isInCall) return;
    if (!isCallEntry(window.history.state)) {
      window.history.pushState({ [CALL_ENTRY]: true }, "", window.location.href);
    }
    const handlePopState = (event: PopStateEvent) => {
      if (!isCallEntry(event.state)) leave();
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isInCall]);

  useEffect(() => {
    if (!hasEnded) return;
    const openPage = () => window.location.reload();
    window.addEventListener("popstate", openPage);
    return () => window.removeEventListener("popstate", openPage);
  }, [hasEnded]);
}
