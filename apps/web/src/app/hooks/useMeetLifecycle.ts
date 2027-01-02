"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

interface UseMeetLifecycleOptions {
  cleanup: () => void;
  keepForReload: () => void;
  abortControllerRef: React.MutableRefObject<AbortController | null>;
}

export function useMeetLifecycle({
  cleanup,
  keepForReload,
  abortControllerRef,
}: UseMeetLifecycleOptions) {
  const [mounted, setMounted] = useState(false);
  const cleanupRef = useRef(cleanup);
  const keep = useEffectEvent(keepForReload);

  useEffect(() => {
    cleanupRef.current = cleanup;
  }, [cleanup]);

  useEffect(() => {
    setMounted(true);
    abortControllerRef.current = new AbortController();

    let isCleanedUp = false;
    const handleBeforeUnload = () => {
      keep();
      cleanupRef.current();
      isCleanedUp = true;
    };
    const handlePageHide = () => {
      if (!isCleanedUp) keep();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", handlePageHide);
      abortControllerRef.current?.abort();
      cleanupRef.current();
    };
  }, [abortControllerRef]);

  return {
    mounted,
  };
}
