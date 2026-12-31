import type { RejoinMedia } from "./rejoin-intent";
import { REMOVED_MESSAGE } from "./setup-notice";
import type { ReconnectRecoveryPhase } from "./types";

export type CallOutcomeKind =
  | "left"
  | "connectionLost"
  | "endedByYou"
  | "endedByHost"
  | "removed";

export const reconnectEndedCall = (reconnect: {
  phase: ReconnectRecoveryPhase | null;
  connectionState: string;
  wasInCall: boolean;
  showsOutcome: boolean;
}): boolean =>
  reconnect.showsOutcome &&
  reconnect.wasInCall &&
  reconnect.connectionState === "error" &&
  reconnect.phase === "failed";

export interface CallPerson {
  id: string;
  name: string;
  isHost: boolean;
  isYou: boolean;
}

export interface CallOutcome {
  kind: CallOutcomeKind;
  roomId: string;
  detail: string | null;
  hostName: string | null;
  people: readonly CallPerson[];
  rejoinMedia: RejoinMedia | null;
  durationMs: number | null;
}

const placeInList = ({ isHost, isYou }: CallPerson): number => (isYou ? 2 : isHost ? 0 : 1);

export const listCallPeople = ({
  userIds,
  myUserId,
  hostUserIds,
  nameOf,
}: {
  userIds: Iterable<string>;
  myUserId: string;
  hostUserIds: ReadonlySet<string>;
  nameOf: (userId: string) => string;
}): CallPerson[] =>
  [...new Set([...userIds, myUserId])]
    .map((id) => ({
      id,
      name: nameOf(id),
      isHost: hostUserIds.has(id),
      isYou: id === myUserId,
    }))
    .sort((left, right) => placeInList(left) - placeInList(right));

export const nameOfEndingHost = (
  people: readonly CallPerson[],
  endedBy: string | null,
): string | null =>
  (
    people.find(({ id, isYou }) => id === endedBy && !isYou) ??
    people.find(({ isHost, isYou }) => isHost && !isYou)
  )?.name ?? null;

const PEOPLE_ROWS = 5;

export const peopleToShow = (
  people: readonly CallPerson[],
): { shown: readonly CallPerson[]; more: number } => {
  if (people.length <= PEOPLE_ROWS) return { shown: people, more: 0 };
  const you = people.filter(({ isYou }) => isYou);
  const others = people.filter(({ isYou }) => !isYou);
  const shown = [...others.slice(0, PEOPLE_ROWS - 1 - you.length), ...you];
  return { shown, more: people.length - shown.length };
};

const counted = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? "" : "s"}`;

export const callLength = (durationMs: number): string => {
  const minutes = Math.floor(durationMs / 60_000);
  if (minutes < 1) return "Less than a minute";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? counted(hours, "hour") : null, rest ? counted(rest, "minute") : null]
    .filter(Boolean)
    .join(" ");
};

const TITLES: Record<Exclude<CallOutcomeKind, "endedByHost">, string> = {
  left: "You left the meeting",
  connectionLost: "You lost your connection",
  endedByYou: "You ended the meeting",
  removed: "You were removed",
};

const DETAILS: Partial<Record<CallOutcomeKind, string>> = {
  connectionLost: "Check your connection, then rejoin.",
  removed: REMOVED_MESSAGE,
};

export interface CallOutcomeView {
  title: string;
  detail: string | null;
  showsPeople: boolean;
  canRejoin: boolean;
  asksForRating: boolean;
}

export const describeCallOutcome = ({
  kind,
  detail,
  hostName,
  durationMs,
}: CallOutcome): CallOutcomeView => {
  const wasInCall = durationMs !== null;
  return {
    title: kind === "endedByHost" ? `${hostName ?? "The host"} ended the meeting` : TITLES[kind],
    detail: detail ?? DETAILS[kind] ?? (wasInCall ? callLength(durationMs) : null),
    showsPeople: wasInCall && kind !== "removed",
    canRejoin: kind === "left" || kind === "connectionLost",
    asksForRating: wasInCall && kind !== "removed" && kind !== "connectionLost",
  };
};

export const CALL_RATING_LABELS = [
  "Very bad",
  "Poor",
  "Fair",
  "Good",
  "Excellent",
] as const;
