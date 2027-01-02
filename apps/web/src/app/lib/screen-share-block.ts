import { canShareScreen } from "./media-captures";

export type ScreenShareBlock = "watching" | "unsupported" | "host" | "audio-only";

export const findScreenShareBlock = ({
  isScreenSharing,
  isWatching,
  isDisabledByHost,
  isAudioOnly,
}: {
  isScreenSharing: boolean;
  isWatching: boolean;
  isDisabledByHost: boolean;
  isAudioOnly: boolean;
}): ScreenShareBlock | null => {
  if (isWatching) return "watching";
  if (isScreenSharing) return null;
  if (!canShareScreen()) return "unsupported";
  if (isDisabledByHost) return "host";
  return isAudioOnly ? "audio-only" : null;
};
