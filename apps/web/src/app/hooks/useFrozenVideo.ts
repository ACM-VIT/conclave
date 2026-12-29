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

export function useFrozenVideo(
  videoRef: RefObject<HTMLVideoElement | null>,
  isCameraOn: boolean,
): boolean {
  const [isFrozen, setIsFrozen] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isCameraOn) return;
    return watchForFrozenVideo(video, setIsFrozen);
  }, [videoRef, isCameraOn]);

  return isFrozen;
}

export const useHasFrozenVideo = (): boolean =>
  useSyncExternalStore(subscribeToFrozenVideos, hasFrozenVideo, () => false);
