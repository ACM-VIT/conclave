"use client";

import { useCallback, useEffect, useState } from "react";
import { readLocal, writeLocal } from "../lib/local-storage";

const DISMISSED_STORAGE_KEY = "conclave_android_upsell_dismissed";

export function useAndroidUpsell(): { isShown: boolean; dismiss: () => void } {
  const [isShown, setIsShown] = useState(false);

  useEffect(() => {
    if (/android/i.test(navigator.userAgent) && !readLocal(DISMISSED_STORAGE_KEY)) setIsShown(true);
  }, []);

  const dismiss = useCallback(() => {
    setIsShown(false);
    writeLocal(DISMISSED_STORAGE_KEY, "1");
  }, []);

  return { isShown, dismiss };
}
