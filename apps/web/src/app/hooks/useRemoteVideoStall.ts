"use client";

import { useEffect, useState, type RefObject } from "react";

export const REMOTE_VIDEO_STALL_MS = 3_500;
const REMOTE_VIDEO_STALL_CHECK_MS = 500;

export type RemoteVideoPlaybackState = {
  isStalled: boolean;
  isWaitingForFirstFrame: boolean;
};

export function useRemoteVideoStall(
  videoRef: RefObject<HTMLVideoElement | null>,
  videoStream: MediaStream | null,
  isScreenShare: boolean,
): RemoteVideoPlaybackState {
  const [isStalled, setIsStalled] = useState(false);
  const [hasRenderedFrame, setHasRenderedFrame] = useState(true);

  useEffect(() => {
    setIsStalled(false);
    const video = videoRef.current;
    if (!video || !videoStream || isScreenShare) {
      setHasRenderedFrame(true);
      return;
    }
    if (typeof video.requestVideoFrameCallback !== "function") {
      setHasRenderedFrame(true);
      return;
    }

    const alreadyHasFrame =
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    setHasRenderedFrame(alreadyHasFrame);

    let cancelled = false;
    let lastFrameAtMs = Date.now();
    let frameCallbackHandle: number | null = null;

    const markFrameRendered = () => {
      if (cancelled) return;
      lastFrameAtMs = Date.now();
      setHasRenderedFrame(true);
      setIsStalled(false);
    };

    const scheduleFrameCallback = () => {
      if (cancelled) return;
      frameCallbackHandle = video.requestVideoFrameCallback(() => {
        if (cancelled) return;
        markFrameRendered();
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

  const active = Boolean(videoStream && !isScreenShare);
  return {
    isStalled: active && isStalled,
    isWaitingForFirstFrame: active && !hasRenderedFrame,
  };
}
