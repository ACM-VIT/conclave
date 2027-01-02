import { ALREADY_IN_CALL_ERROR, type OwnSeats } from "@conclave/meeting-core/own-seats";
import {
  ASKED_TOO_OFTEN_ERROR,
  KEPT_OUT_ERROR,
  type WaitingRoomStatus,
} from "@conclave/meeting-core/waiting-room";
import { isInTransit, isKnocking } from "./knocking";
import type { SetupNotice } from "./setup-notice";
import type { ConnectionState, MeetError } from "./types";
import { mediaErrorAdvice } from "./utils";

export type JoinAction = "join" | "switch" | "beside";
export type EntryAction = "new" | JoinAction;

export const OWN_SEATS: Record<EntryAction, OwnSeats> = {
  new: "ask",
  join: "ask",
  switch: "switch",
  beside: "beside",
};

export type WaitingFor = Pick<WaitingRoomStatus, "hostPresent" | "hostName">;

export type JoinCardPhase =
  | { kind: "ready" }
  | { kind: "alreadyInCall" }
  | { kind: "joining"; action: EntryAction }
  | { kind: "inviteCode"; wasWrong: boolean }
  | { kind: "waiting"; waitingFor: WaitingFor }
  | { kind: "declined"; reason: string }
  | { kind: "notFound" }
  | { kind: "ended" }
  | { kind: "failed"; action: EntryAction; reason: string };

export const READY_TO_JOIN: JoinCardPhase = { kind: "ready" };
export const SLOW_JOIN_MS = 2000;

const CHECK_CONNECTION = "Check your connection.";
const LOOKS_TECHNICAL =
  /xhr|poll|websocket|transport|socket|network|fetch|timeout|load failed|econnrefused|err_/i;

export const declinedReason = (hostName: string | null): string =>
  hostName ? `${hostName} declined your request.` : "Your request was declined.";

const failureReason = (error: MeetError | null): string => {
  if (!error) return CHECK_CONNECTION;
  if (error.message === KEPT_OUT_ERROR) return "A host has to let you back in.";
  if (error.causes) return mediaErrorAdvice(error) ?? "Check your camera and mic.";
  switch (error.code) {
    case "PERMISSION_DENIED":
      return "Allow your camera and mic in your browser.";
    case "MEDIA_ERROR":
      return "Check your camera and mic.";
    case "UNKNOWN": {
      const reason = error.message.trim();
      return !reason || LOOKS_TECHNICAL.test(reason) ? CHECK_CONNECTION : reason;
    }
    case "CONNECTION_FAILED":
    case "JOIN_REJECTED":
    case "NETWORK_BLOCKED":
    case "ROOM_NOT_FOUND":
    case "MEETING_ENDED":
    case "TRANSPORT_ERROR":
      return CHECK_CONNECTION;
  }
};

const NOT_TOLD_YET: WaitingFor = { hostPresent: true, hostName: null };

export const joinCardPhase = ({
  action,
  connectionState,
  settledState,
  waitingRoom,
  notice,
  inviteCode,
  error,
}: {
  action: EntryAction | null;
  connectionState: ConnectionState;
  settledState: ConnectionState;
  waitingRoom: WaitingRoomStatus | null;
  notice: SetupNotice | null;
  inviteCode: { wasWrong: boolean } | null;
  error: MeetError | null;
}): JoinCardPhase => {
  if (notice) {
    return notice.kind === "rejected"
      ? { kind: "declined", reason: declinedReason(notice.hostName) }
      : READY_TO_JOIN;
  }
  if (inviteCode) return { kind: "inviteCode", wasWrong: inviteCode.wasWrong };
  if (isKnocking(connectionState, settledState)) {
    return { kind: "waiting", waitingFor: waitingRoom ?? NOT_TOLD_YET };
  }
  if (connectionState === "error" || (action && error && !isInTransit(connectionState))) {
    if (error?.code === "ROOM_NOT_FOUND") return { kind: "notFound" };
    if (error?.message === ALREADY_IN_CALL_ERROR) return { kind: "alreadyInCall" };
    if (error?.code === "MEETING_ENDED") return { kind: "ended" };
    if (error?.message === ASKED_TOO_OFTEN_ERROR) {
      return { kind: "declined", reason: ASKED_TOO_OFTEN_ERROR };
    }
    return { kind: "failed", action: action ?? "join", reason: failureReason(error) };
  }
  if (action || isInTransit(connectionState)) return { kind: "joining", action: action ?? "join" };
  return READY_TO_JOIN;
};

export const withViewerInCall = (phase: JoinCardPhase, viewerIsHere: boolean): JoinCardPhase =>
  phase.kind === "ready" && viewerIsHere ? { kind: "alreadyInCall" } : phase;

export const isInCallElsewhere = (phase: JoinCardPhase): boolean =>
  phase.kind === "alreadyInCall" ||
  (phase.kind === "joining" && OWN_SEATS[phase.action] !== "ask");

export const meetingOwnsMedia = (phase: JoinCardPhase): boolean =>
  phase.kind === "joining" || phase.kind === "inviteCode" || phase.kind === "waiting";

export type JoinCardWords = { title: string; detail: string | null };

const JOIN_WORDS = {
  busy: "Joining…",
  slow: "Still joining",
  failed: "Couldn't join",
  announced: "Joining the meeting.",
};
export const ENTRY_WORDS: Record<EntryAction, typeof JOIN_WORDS> = {
  new: {
    busy: "Starting…",
    slow: "Still starting",
    failed: "Couldn't start",
    announced: "Starting the meeting.",
  },
  join: JOIN_WORDS,
  switch: {
    busy: "Switching…",
    slow: "Still switching",
    failed: "Couldn't switch",
    announced: "Switching to this device.",
  },
  beside: JOIN_WORDS,
};

const waitingWords = (
  { hostPresent, hostName }: WaitingFor,
  showsWhoToWaitFor: boolean,
): JoinCardWords => {
  if (!hostPresent) {
    return { title: "No one is here yet", detail: "We'll ask to join when someone arrives." };
  }
  return {
    title: "Asking to join",
    detail: showsWhoToWaitFor
      ? "No one can see or hear you yet."
      : `${hostName ?? "Someone in the call"} can let you in.`,
  };
};

export const joinCardWords = (
  phase: JoinCardPhase,
  {
    isRoutedRoom,
    isSlow,
    showsWhoToWaitFor,
  }: { isRoutedRoom: boolean; isSlow: boolean; showsWhoToWaitFor: boolean },
): JoinCardWords => {
  const ready: JoinCardWords = isRoutedRoom
    ? { title: "Ready to join?", detail: "Check your camera and mic before you join." }
    : { title: "Start or join a meeting", detail: null };
  const alreadyInCall: JoinCardWords = isRoutedRoom
    ? { title: "Already in this call", detail: "Switching ends it on your other tab or device." }
    : { title: ready.title, detail: "You're already in this call" };
  switch (phase.kind) {
    case "ready":
      return ready;
    case "alreadyInCall":
      return alreadyInCall;
    case "joining":
      if (isSlow && isRoutedRoom) {
        return { title: ENTRY_WORDS[phase.action].slow, detail: "This is taking longer than usual." };
      }
      return isInCallElsewhere(phase) ? alreadyInCall : ready;
    case "inviteCode":
      return { title: "Enter the invite code", detail: "This meeting asks for one." };
    case "waiting":
      return waitingWords(phase.waitingFor, showsWhoToWaitFor);
    case "declined":
      return { title: "You weren't let in", detail: phase.reason };
    case "notFound":
      return isRoutedRoom
        ? { title: "Meeting not found", detail: "Check the code with whoever sent it." }
        : { title: ready.title, detail: "No meeting has this code" };
    case "ended":
      return isRoutedRoom
        ? { title: "This meeting has ended", detail: "You can join if the host starts it again." }
        : { title: ready.title, detail: "This meeting has ended" };
    case "failed":
      return isRoutedRoom
        ? {
            title: ENTRY_WORDS[phase.action].failed,
            detail: phase.reason,
          }
        : {
            title: "Couldn't connect",
            detail: phase.reason === CHECK_CONNECTION ? null : phase.reason,
          };
  }
};

export const waitingForLabel = ({ hostPresent, hostName }: WaitingFor): string =>
  hostPresent ? (hostName ?? "Someone in the call") : "Someone to arrive";

export const joinCardAnnouncement = (
  phase: JoinCardPhase,
  { isSlow, showsWhoToWaitFor }: { isSlow: boolean; showsWhoToWaitFor: boolean },
): string => {
  if (phase.kind === "ready") return "";
  if (phase.kind === "joining" && !isSlow) {
    return ENTRY_WORDS[phase.action].announced;
  }
  if (phase.kind === "inviteCode" && phase.wasWrong) return "That invite code isn't right.";
  const { title, detail } = joinCardWords(phase, { isRoutedRoom: true, isSlow, showsWhoToWaitFor });
  const who =
    phase.kind === "waiting" && showsWhoToWaitFor && phase.waitingFor.hostPresent
      ? `${waitingForLabel(phase.waitingFor)} can let you in.`
      : null;
  return [`${title}.`, who, detail].filter(Boolean).join(" ");
};
