"use client";

import { useCallback, useEffect, useState } from "react";
import { getNoiseCancellationSourceTrack } from "../lib/noise-cancellation";
import { watchSilentMicrophone } from "../lib/silent-microphone";

export type SilentMicrophone = { isShown: boolean; dismiss: () => void };

export function useSilentMicrophone({
  isLive,
  localStream,
}: {
  isLive: boolean;
  localStream: MediaStream | null;
}): SilentMicrophone {
  const [silent, setSilent] = useState<string | null>(null);
  const [isDismissed, setIsDismissed] = useState(false);
  const sent = localStream?.getAudioTracks()[0];
  const microphone = getNoiseCancellationSourceTrack(sent) ?? sent;

  useEffect(() => {
    if (!isLive || !microphone) return;
    try {
      return watchSilentMicrophone(microphone, (isSilent) => {
        setSilent(isSilent ? microphone.label : null);
        if (!isSilent) setIsDismissed(false);
      });
    } catch (error) {
      console.warn("[Meets] Nobody is told about a silent microphone:", error);
    }
  }, [isLive, microphone]);

  useEffect(
    () => () => {
      setSilent(null);
      setIsDismissed(false);
    },
    [isLive],
  );

  const dismiss = useCallback(() => setIsDismissed(true), []);
  return { isShown: isLive && silent !== null && silent === microphone?.label && !isDismissed, dismiss };
}
