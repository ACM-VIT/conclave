"use client";

import {
  useEffect,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import {
  hasFrozenVideo,
  subscribeToFrozenVideos,
  watchForFrozenVideo,
} from "../lib/frozen-video";
import type { ConnectionQualityStats } from "./useConnectionQuality";

export function useFrozenVideo(
  videoRef: RefObject<HTMLVideoElement | null>,
  isCameraExpected: boolean,
): boolean {
  const [isFrozen, setIsFrozen] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isCameraExpected) return;
    return watchForFrozenVideo(video, setIsFrozen);
  }, [videoRef, isCameraExpected]);

  return isFrozen;
}

export function useIsCallStruggling({
  isRecovering,
  isAudioOnly,
  connectionStats,
}: {
  isRecovering: boolean;
  isAudioOnly: boolean;
  connectionStats?: Pick<ConnectionQualityStats, "quality" | "emergencyMode">;
}): boolean {
  const isAnyVideoFrozen = useSyncExternalStore(
    subscribeToFrozenVideos,
    hasFrozenVideo,
    () => false,
  );
  return (
    isRecovering ||
    (isAnyVideoFrozen && !isAudioOnly) ||
    connectionStats?.quality === "poor" ||
    connectionStats?.emergencyMode === true
  );
}
