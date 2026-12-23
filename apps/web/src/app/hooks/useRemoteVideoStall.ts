"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

export const REMOTE_VIDEO_STALL_MS = 3_500;
const REMOTE_VIDEO_STALL_CHECK_MS = 500;

export type RemoteVideoPlaybackState = {
  isStalled: boolean;
  isWaitingForFirstFrame: boolean;
};

const supportsRequestVideoFrameCallback = (): boolean =>
  typeof HTMLVideoElement !== "undefined" &&
  typeof HTMLVideoElement.prototype.requestVideoFrameCallback === "function";

export function useRemoteVideoStall(
  videoRef: RefObject<HTMLVideoElement | null>,
  videoStream: MediaStream | null,
  isScreenShare: boolean,
): RemoteVideoPlaybackState {
  const [stalledStream, setStalledStream] = useState<MediaStream | null>(null);
  const [renderedStream, setRenderedStream] = useState<MediaStream | null>(
    null,
  );

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || !videoStream || isScreenShare) {
      setRenderedStream((current) => (current === null ? current : null));
      setStalledStream((current) => (current === null ? current : null));
      return;
    }
    if (typeof video.requestVideoFrameCallback !== "function") {
      return;
    }

    const alreadyHasFrame =
      video.srcObject === videoStream &&
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    if (alreadyHasFrame) {
      setRenderedStream(videoStream);
      setStalledStream((current) => (current === videoStream ? null : current));
    }

    let cancelled = false;
    let lastFrameAtMs = Date.now();
    let frameCallbackHandle: number | null = null;

    const markFrameRendered = () => {
      if (cancelled) return;
      lastFrameAtMs = Date.now();
      setRenderedStream(videoStream);
      setStalledStream((current) => (current === videoStream ? null : current));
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
        setStalledStream(videoStream);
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
  const rvfcSupported = supportsRequestVideoFrameCallback();
  return {
    isStalled: active && rvfcSupported && stalledStream === videoStream,
    isWaitingForFirstFrame:
      active && rvfcSupported && renderedStream !== videoStream,
  };
}
