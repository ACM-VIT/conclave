"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from "react";

const STORAGE_PREFIX = "conclave:hint:";
const TIME_ON_SCREEN_MS = 8000;

export const TipOfThisCall = createContext<RefObject<string | null> | null>(null);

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

export function useOneTimeHint(
  id: string,
  { enabled = true, delay = 0 }: UseOneTimeHintOptions = {},
): OneTimeHint {
  const tipOfThisCall = useContext(TipOfThisCall);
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
      if (!tipOfThisCall || timeLeftRef.current <= 0 || isSeen(id)) return;
      tipOfThisCall.current ??= id;
      if (tipOfThisCall.current === id) setIsShown(true);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [id, enabled, delay, tipOfThisCall]);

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
