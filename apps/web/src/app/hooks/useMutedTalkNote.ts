"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Consumer } from "mediasoup-client/types";
import { detectBrowserFamily } from "../lib/blocked-media";
import { createLoudspeakerMeter } from "../lib/loudspeaker-level";
import { watchMutedTalk } from "../lib/muted-talk";
import { getNoiseCancellationSourceTrack } from "../lib/noise-cancellation";
import { usePageVisible } from "./usePageVisible";

const NOTE_MS = 6_000;
const SAME_TALK_MS = 60_000;

export type MutedTalkNote = { isShown: boolean; dismiss: () => void };

export function useMutedTalkNote({
  isMuted,
  hasAudience,
  localStream,
  consumersRef,
}: {
  isMuted: boolean;
  hasAudience: boolean;
  localStream: MediaStream | null;
  consumersRef: RefObject<ReadonlyMap<string, Consumer>>;
}): MutedTalkNote {
  const [isShown, setIsShown] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const lastTalkAtRef = useRef(-Infinity);
  const isPageVisible = usePageVisible();
  const microphone = localStream?.getAudioTracks()[0];
  const isListening = isMuted && hasAudience && isPageVisible && !isDismissed;

  useEffect(() => {
    if (!isListening || !microphone || detectBrowserFamily(navigator.userAgent) === "firefox") return;
    const loudest = createLoudspeakerMeter();
    return watchMutedTalk(
      getNoiseCancellationSourceTrack(microphone) ?? microphone,
      () =>
        loudest(
          [...consumersRef.current.values()].flatMap(({ kind, rtpReceiver }) =>
            kind === "audio" && rtpReceiver ? [rtpReceiver] : [],
          ),
        ),
      () => {
        const isSameTalk = performance.now() - lastTalkAtRef.current < SAME_TALK_MS;
        lastTalkAtRef.current = performance.now();
        if (!isSameTalk) setIsShown(true);
      },
    );
  }, [isListening, microphone, consumersRef]);

  useEffect(() => {
    if (!isShown) return;
    const hiding = window.setTimeout(() => setIsShown(false), NOTE_MS);
    return () => window.clearTimeout(hiding);
  }, [isShown]);

  useEffect(
    () => () => {
      lastTalkAtRef.current = -Infinity;
      setIsShown(false);
      setIsDismissed(false);
    },
    [isMuted],
  );

  const dismiss = useCallback(() => setIsDismissed(true), []);
  return { isShown: isShown && isListening, dismiss };
}
