"use client";

import { useEffect, useState, type RefObject } from "react";

export const REMOTE_VIDEO_STALL_MS = 3_500;
const REMOTE_VIDEO_STALL_CHECK_MS = 500;

export function useRemoteVideoStall(
  videoRef: RefObject<HTMLVideoElement | null>,
  videoStream: MediaStream | null,
  isScreenShare: boolean,
): boolean {
  const [isStalled, setIsStalled] = useState(false);

  useEffect(() => {
    setIsStalled(false);
    const video = videoRef.current;
    if (!video || !videoStream || isScreenShare) {
      return;
    }
    if (typeof video.requestVideoFrameCallback !== "function") {
      return;
    }

    let cancelled = false;
    let lastFrameAtMs = Date.now();
    let frameCallbackHandle: number | null = null;

    const scheduleFrameCallback = () => {
      if (cancelled) return;
      frameCallbackHandle = video.requestVideoFrameCallback(() => {
        if (cancelled) return;
        lastFrameAtMs = Date.now();
        setIsStalled(false);
        scheduleFrameCallback();
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        lastFrameAtMs = Date.now();
      }
    };

    scheduleFrameCallback();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const intervalId = window.setInterval(() => {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        lastFrameAtMs = Date.now();
        return;
      }
      if (Date.now() - lastFrameAtMs >= REMOTE_VIDEO_STALL_MS) {
        setIsStalled(true);
      }
    }, REMOTE_VIDEO_STALL_CHECK_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (
        frameCallbackHandle !== null &&
        typeof video.cancelVideoFrameCallback === "function"
      ) {
        video.cancelVideoFrameCallback(frameCallbackHandle);
      }
    };
  }, [videoRef, videoStream, isScreenShare]);

  return Boolean(videoStream && !isScreenShare && isStalled);
}
