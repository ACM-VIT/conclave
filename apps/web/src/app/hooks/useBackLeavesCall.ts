"use client";

import { useEffect, useEffectEvent, useRef } from "react";

const CALL_ENTRY = "conclaveCall";

const isCallEntry = (state: unknown): boolean =>
  typeof state === "object" && state !== null && CALL_ENTRY in state;

interface UseBackLeavesCallOptions {
  isInCall: boolean;
  onLeave: () => void;
}

export function useBackLeavesCall({ isInCall, onLeave }: UseBackLeavesCallOptions) {
  const isSteppingOffRef = useRef(false);
  const isPageClosingRef = useRef(false);

  const matchEntryToCall = useEffectEvent(() => {
    if (isSteppingOffRef.current || isPageClosingRef.current) return;
    if (isInCall === isCallEntry(window.history.state)) return;
    if (isInCall) {
      window.history.pushState({ [CALL_ENTRY]: true }, "", window.location.href);
      return;
    }
    isSteppingOffRef.current = true;
    window.history.back();
  });

  const handlePopState = useEffectEvent((event: PopStateEvent) => {
    if (isSteppingOffRef.current) {
      isSteppingOffRef.current = false;
      matchEntryToCall();
      return;
    }
    if (!isInCall) window.location.reload();
    else if (!isCallEntry(event.state)) onLeave();
  });

  const handleRestore = useEffectEvent(() => {
    isPageClosingRef.current = false;
    matchEntryToCall();
  });

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => handlePopState(event);
    const onBeforeUnload = () => {
      isPageClosingRef.current = true;
    };
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) handleRestore();
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("beforeunload", onBeforeUnload, { capture: true });
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", onBeforeUnload, { capture: true });
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  useEffect(() => matchEntryToCall(), [isInCall]);
}
