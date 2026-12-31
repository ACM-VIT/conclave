const MIRROR_MY_VIDEO_STORAGE_KEY = "conclave:mirror-my-video";

const listeners = new Set<() => void>();
let choiceThatCouldNotBeStored: boolean | null = null;

export const readMirrorMyVideo = (): boolean => {
  if (choiceThatCouldNotBeStored !== null) return choiceThatCouldNotBeStored;
  try {
    return window.localStorage.getItem(MIRROR_MY_VIDEO_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
};

export const writeMirrorMyVideo = (isOn: boolean) => {
  try {
    window.localStorage.setItem(
      MIRROR_MY_VIDEO_STORAGE_KEY,
      isOn ? "on" : "off",
    );
    choiceThatCouldNotBeStored = null;
  } catch {
    choiceThatCouldNotBeStored = isOn;
  }
  for (const listener of listeners) listener();
};

export const subscribeMirrorMyVideo = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

const isRearCamera = (stream: MediaStream | null): boolean =>
  stream
    ?.getVideoTracks()
    .some((track) => track.getSettings().facingMode === "environment") ?? false;

export const isSelfViewMirrored = (
  mirrorMyVideo: boolean,
  cameraStream: MediaStream | null,
): boolean => mirrorMyVideo && !isRearCamera(cameraStream);
