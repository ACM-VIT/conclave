"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Consumer } from "mediasoup-client/types";
import { detectBrowserFamily } from "../lib/blocked-media";
import { createLoudspeakerMeter } from "../lib/loudspeaker-level";
import { watchMutedTalk } from "../lib/muted-talk";
import { getNoiseCancellationSourceTrack } from "../lib/noise-cancellation";

const NOTE_MS = 6_000;
const SAME_TALK_MS = 60_000;

export type MutedTalkNote = { isShown: boolean; dismiss: () => void };

export function useMutedTalkNote({
  isListening,
  localStream,
  consumersRef,
}: {
  isListening: boolean;
  localStream: MediaStream | null;
  consumersRef: RefObject<ReadonlyMap<string, Consumer>>;
}): MutedTalkNote {
  const [isShown, setIsShown] = useState(false);
  const isDismissedRef = useRef(false);
  const microphone = localStream?.getAudioTracks()[0];

  useEffect(() => {
    if (!isListening || !microphone || detectBrowserFamily(navigator.userAgent) === "firefox") return;
    const loudest = createLoudspeakerMeter();
    let lastTalkAt = -Infinity;
    let hiding: number | undefined;
    isDismissedRef.current = false;
    const stop = watchMutedTalk(
      getNoiseCancellationSourceTrack(microphone) ?? microphone,
      () =>
        loudest(
          [...consumersRef.current.values()].flatMap(({ kind, rtpReceiver }) =>
            kind === "audio" && rtpReceiver ? [rtpReceiver] : [],
          ),
        ),
      () => {
        const isSameTalk = performance.now() - lastTalkAt < SAME_TALK_MS;
        lastTalkAt = performance.now();
        if (isSameTalk || isDismissedRef.current) return;
        setIsShown(true);
        hiding = window.setTimeout(() => setIsShown(false), NOTE_MS);
      },
    );
    return () => {
      stop();
      window.clearTimeout(hiding);
      setIsShown(false);
    };
  }, [isListening, microphone, consumersRef]);

  const dismiss = useCallback(() => {
    isDismissedRef.current = true;
    setIsShown(false);
  }, []);
  return { isShown, dismiss };
}
