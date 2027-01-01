"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_PREFIX = "conclave:hint:";
const TIP_OF_THIS_CALL_KEY = "conclave:tip-of-this-call";
const TIME_ON_SCREEN_MS = 8000;

interface UseOneTimeHintOptions {
  enabled?: boolean;
  delay?: number;
}

interface OneTimeHint {
  visible: boolean;
  dismiss: () => void;
}

const isSeen = (id: string): boolean => {
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + id) === "1";
  } catch {
    return false;
  }
};

const claimThisCall = (id: string): boolean => {
  try {
    const claimedBy = window.sessionStorage.getItem(TIP_OF_THIS_CALL_KEY);
    if (claimedBy !== null) return claimedBy === id;
    window.sessionStorage.setItem(TIP_OF_THIS_CALL_KEY, id);
  } catch {
  }
  return true;
};

export const allowTipInNextCall = (): void => {
  try {
    window.sessionStorage.removeItem(TIP_OF_THIS_CALL_KEY);
  } catch {
  }
};

export function useOneTimeHint(
  id: string,
  { enabled = true, delay = 0 }: UseOneTimeHintOptions = {},
): OneTimeHint {
  const [isShown, setIsShown] = useState(false);
  const timeLeftRef = useRef(TIME_ON_SCREEN_MS);
  const visible = isShown && enabled;

  const dismiss = useCallback(() => {
    setIsShown(false);
    timeLeftRef.current = 0;
    try {
      window.localStorage.setItem(STORAGE_PREFIX + id, "1");
    } catch {
    }
  }, [id]);

  useEffect(() => {
    if (!enabled) {
      setIsShown(false);
      return;
    }
    const timer = window.setTimeout(() => {
      if (timeLeftRef.current > 0 && !isSeen(id) && claimThisCall(id)) setIsShown(true);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [id, enabled, delay]);

  useEffect(() => {
    if (!visible) return;
    const shownAt = Date.now();
    const timer = window.setTimeout(dismiss, timeLeftRef.current);
    return () => {
      window.clearTimeout(timer);
      timeLeftRef.current = Math.max(0, timeLeftRef.current - (Date.now() - shownAt));
    };
  }, [visible, dismiss]);

  return { visible, dismiss };
}
