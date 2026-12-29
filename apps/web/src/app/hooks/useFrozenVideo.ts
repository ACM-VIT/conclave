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
  isCameraShown: boolean,
): boolean {
  const [isFrozen, setIsFrozen] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isCameraShown) return;
    return watchForFrozenVideo(video, setIsFrozen);
  }, [videoRef, isCameraShown]);

  return isFrozen;
}

export const useHasFrozenVideo = (): boolean =>
  useSyncExternalStore(subscribeToFrozenVideos, hasFrozenVideo, () => false);
