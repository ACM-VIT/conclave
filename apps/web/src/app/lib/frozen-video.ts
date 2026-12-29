const CHECK_INTERVAL_MS = 500;
const FROZEN_AFTER_CHECKS = 8;
const BROKEN_FLOW_AFTER_CHECKS = 4;
const BACK_AFTER_CHECKS = 3;

const frozenVideos = new Set<HTMLVideoElement>();
const listeners = new Set<() => void>();

export const subscribeToFrozenVideos = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const hasFrozenVideo = (): boolean => frozenVideos.size > 0;

export const watchForFrozenVideo = (
  video: HTMLVideoElement,
  onChange: (isFrozen: boolean) => void,
): (() => void) => {
  if (typeof video.requestVideoFrameCallback !== "function") return () => {};

  let hasNewFrame = false;
  let checksWithFrames = 0;
  let checksWithoutFrames = 0;

  const setFrozen = (isFrozen: boolean) => {
    if (frozenVideos.has(video) === isFrozen) return;
    if (isFrozen) frozenVideos.add(video);
    else frozenVideos.delete(video);
    onChange(isFrozen);
    for (const listener of [...listeners]) listener();
  };
  const awaitFrame = () =>
    video.requestVideoFrameCallback(() => {
      hasNewFrame = true;
    });

  let frameCallbackId = awaitFrame();
  const checkTimer = setInterval(() => {
    if (hasNewFrame) {
      hasNewFrame = false;
      frameCallbackId = awaitFrame();
      checksWithoutFrames = 0;
      checksWithFrames += 1;
      if (checksWithFrames >= BACK_AFTER_CHECKS) setFrozen(false);
      return;
    }
    if (video.ownerDocument.hidden) {
      checksWithoutFrames = 0;
      return;
    }
    checksWithoutFrames += 1;
    if (checksWithoutFrames >= BROKEN_FLOW_AFTER_CHECKS) checksWithFrames = 0;
    if (checksWithoutFrames >= FROZEN_AFTER_CHECKS) setFrozen(true);
  }, CHECK_INTERVAL_MS);

  return () => {
    clearInterval(checkTimer);
    video.cancelVideoFrameCallback(frameCallbackId);
    setFrozen(false);
  };
};
