export type SetupNotice =
  | { kind: "ended"; message: string | null }
  | { kind: "removed"; message: string }
  | { kind: "moved"; message: string }
  | { kind: "rejected"; hostName: string | null };

export const ENDED_MESSAGE = "The host ended this meeting.";

export const endedNotice = (message: string | null): SetupNotice => ({ kind: "ended", message });

export const REMOVED_MESSAGE = "The host removed you from this meeting.";

export const removedNotice = (): SetupNotice => ({ kind: "removed", message: REMOVED_MESSAGE });

export const MOVED_MESSAGE = "You're in it in another tab or on another device.";

export const movedNotice = (): SetupNotice => ({ kind: "moved", message: MOVED_MESSAGE });

export const declinedNotice = (hostName: string | null): SetupNotice => ({
  kind: "rejected",
  hostName,
});
