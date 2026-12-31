export type SetupNotice =
  | { kind: "ended"; message: string | null }
  | { kind: "removed"; message: string }
  | { kind: "rejected"; hostName: string | null };

export const ENDED_MESSAGE = "The host ended this meeting.";

export const endedNotice = (message: string | null): SetupNotice => ({ kind: "ended", message });

export const REMOVED_MESSAGE = "The host removed you from this meeting.";

export const removedNotice = (): SetupNotice => ({ kind: "removed", message: REMOVED_MESSAGE });

export const declinedNotice = (hostName: string | null): SetupNotice => ({
  kind: "rejected",
  hostName,
});
