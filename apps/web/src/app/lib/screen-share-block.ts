import { canShareScreen } from "./media-captures";

export type ScreenShareBlock = "watching" | "unsupported" | "audio-only";

export const findScreenShareBlock = ({
  isScreenSharing,
  isWatching,
  isAudioOnly,
}: {
  isScreenSharing: boolean;
  isWatching: boolean;
  isAudioOnly: boolean;
}): ScreenShareBlock | null => {
  if (isWatching) return "watching";
  if (isScreenSharing) return null;
  if (!canShareScreen()) return "unsupported";
  return isAudioOnly ? "audio-only" : null;
};
