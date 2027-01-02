"use client";

import { useCallback, useEffect, useState } from "react";
import { microphoneKey } from "../lib/device-changes";
import { getNoiseCancellationSourceTrack } from "../lib/noise-cancellation";
import { watchSilentMicrophone } from "../lib/silent-microphone";
import { usePageVisible } from "./usePageVisible";

const microphoneOf = (sent: MediaStreamTrack) => getNoiseCancellationSourceTrack(sent) ?? sent;

export type SilentMicrophone = { isShown: boolean; dismiss: () => void };

export function useSilentMicrophone({
  isMuted,
  isInCall,
  localStream,
}: {
  isMuted: boolean;
  isInCall: boolean;
  localStream: MediaStream | null;
}): SilentMicrophone {
  const [silent, setSilent] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const isPageVisible = usePageVisible();
  const sent = localStream?.getAudioTracks()[0];
  const key = sent ? microphoneKey(microphoneOf(sent)) : null;
  const isLive = isInCall && !isMuted;

  useEffect(() => {
    if (!isLive || !isPageVisible || !sent) return;
    try {
      return watchSilentMicrophone(microphoneOf(sent), (sound) => {
        setSilent(sound === "silent" ? key : null);
        if (sound === "heard") setDismissed((current) => (current === key ? null : current));
      });
    } catch (error) {
      console.warn("[Meets] Nobody is told about a silent microphone:", error);
    }
  }, [isLive, isPageVisible, sent, key]);

  useEffect(
    () => () => {
      setSilent(null);
      setDismissed(null);
    },
    [isMuted],
  );

  const dismiss = useCallback(() => setDismissed(key), [key]);
  return { isShown: isLive && silent !== null && silent === key && dismissed !== key, dismiss };
}
