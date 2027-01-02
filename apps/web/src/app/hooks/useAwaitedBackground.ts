"use client";

import { useEffect, useEffectEvent, useState } from "react";
import type { Producer } from "../lib/types";

const NOTICE_DELAY_MS = 1000;
const FAILED_FOR_MS = 2000;

export function useAwaitedBackground({
  isAwaiting,
  hasFailed,
  videoProducerRef,
  onFailed,
}: {
  isAwaiting: boolean;
  hasFailed: boolean;
  videoProducerRef: React.RefObject<Producer | null>;
  onFailed: () => void;
}): boolean {
  const [isUnseen, setIsUnseen] = useState(false);
  useEffect(() => {
    if (!isAwaiting) return;
    const timer = setTimeout(
      () => setIsUnseen(videoProducerRef.current?.track?.readyState !== "live"),
      NOTICE_DELAY_MS,
    );
    return () => {
      clearTimeout(timer);
      setIsUnseen(false);
    };
  }, [isAwaiting, videoProducerRef]);

  const giveUp = useEffectEvent(onFailed);
  const isFailing = isAwaiting && hasFailed;
  useEffect(() => {
    if (!isFailing) return;
    const timer = setTimeout(() => giveUp(), FAILED_FOR_MS);
    return () => clearTimeout(timer);
  }, [isFailing]);

  return isUnseen;
}
