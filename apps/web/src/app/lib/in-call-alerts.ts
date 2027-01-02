import type { MeetError } from "./types";
import {
  blockedMediaDirections,
  type MediaPathHealth,
} from "./media-path-recovery";

/**
 * The alerts shown over a call. Blocked media comes only from the per
 * direction media health, so clearing or replacing the shared error (an
 * unmute, a device change) can never hide it.
 */
export const deriveInCallAlerts = ({
  meetError,
  mediaPathHealth,
  isCallCutOff,
}: {
  meetError: MeetError | null;
  mediaPathHealth: MediaPathHealth;
  isCallCutOff: boolean;
}): { mediaBlocked: boolean; isReconnecting: boolean; error: MeetError | null } => {
  const mediaBlocked = blockedMediaDirections(mediaPathHealth).length > 0;
  return {
    mediaBlocked,
    isReconnecting: isCallCutOff && !mediaBlocked,
    error: meetError?.code === "NETWORK_BLOCKED" ? null : meetError,
  };
};
