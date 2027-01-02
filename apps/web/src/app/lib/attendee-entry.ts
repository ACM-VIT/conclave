import type { JoinCardPhase } from "./join-card";
import type { SetupNotice } from "./setup-notice";
import { askForRecording, gettingReady, type WebinarDetails } from "./webinar-words";

export type AttendeeAction = { label: string; does: "home" | "reload" };

export type AttendeeView =
  | {
      card: "webinar";
      headline: string;
      note: string | null;
      actions: readonly AttendeeAction[];
      waitsForStart?: true;
    }
  | {
      card: "small";
      title: string;
      detail: string | null;
      actions: readonly AttendeeAction[];
      inviteCode?: { wasWrong: boolean; isChecking: boolean };
    };

export type AttendeeWait = "start" | "inviteCode";

export const attendeeWait = (view: AttendeeView): AttendeeWait | null => {
  if (view.card === "webinar") return view.waitsForStart ? "start" : null;
  return view.inviteCode ? "inviteCode" : null;
};

export const WEBINAR_START_CHECK_MS = 15_000;

const HOME: AttendeeAction = { label: "Home", does: "home" };
const REJOIN: AttendeeAction = { label: "Rejoin", does: "reload" };
const LEAVE: AttendeeAction = { label: "Leave", does: "home" };
const NOT_STARTED = /not live|not started|not ready/i;

const hasNotStarted = (phase: JoinCardPhase, webinar: WebinarDetails | null): boolean =>
  (phase.kind === "failed" && NOT_STARTED.test(phase.reason)) ||
  (phase.kind === "notFound" && webinar !== null);

export const attendeeView = ({
  phase,
  notice,
  hasLeft,
  waitedFor,
  isWebinar,
  webinar,
}: {
  phase: JoinCardPhase;
  notice: SetupNotice | null;
  hasLeft: boolean;
  waitedFor: AttendeeWait | null;
  isWebinar: boolean;
  webinar: WebinarDetails | null;
}): AttendeeView => {
  const event = isWebinar ? "webinar" : "meeting";
  const askForInviteCode = (wasWrong: boolean, isChecking: boolean): AttendeeView => ({
    card: "small",
    title: "Enter the invite code",
    detail: `This ${event} asks for one.`,
    actions: [],
    inviteCode: { wasWrong, isChecking },
  });
  if (notice?.kind === "ended") {
    return {
      card: "webinar",
      headline: "Ended",
      note: notice.message ?? askForRecording(webinar?.hostName),
      actions: [HOME],
    };
  }
  if (notice?.kind === "removed") {
    return { card: "small", title: "You were removed", detail: notice.message, actions: [HOME] };
  }
  if (notice?.kind === "moved") {
    return {
      card: "small",
      title: `Your ${event} moved`,
      detail: notice.message,
      actions: [REJOIN, HOME],
    };
  }
  if (hasLeft && phase.kind === "ready") {
    return {
      card: "small",
      title: `You left the ${event}`,
      detail: null,
      actions: [REJOIN, HOME],
    };
  }
  if (hasNotStarted(phase, webinar) || (waitedFor === "start" && phase.kind === "joining")) {
    return {
      card: "webinar",
      headline: "Starting soon",
      note: gettingReady(webinar?.hostName),
      actions: [LEAVE],
      waitsForStart: true,
    };
  }
  switch (phase.kind) {
    case "ready":
    case "alreadyInCall":
    case "joining":
      return phase.kind === "joining" && waitedFor === "inviteCode"
        ? askForInviteCode(false, true)
        : { card: "webinar", headline: "Joining…", note: null, actions: [LEAVE] };
    case "inviteCode":
      return askForInviteCode(phase.wasWrong, false);
    case "waiting":
      return {
        card: "webinar",
        headline: "Asking to join",
        note: phase.waitingFor.hostPresent
          ? `${phase.waitingFor.hostName ?? "The host"} can let you in.`
          : "We'll ask when the host arrives.",
        actions: [LEAVE],
      };
    case "declined":
      return {
        card: "small",
        title: "You weren't let in",
        detail: phase.reason,
        actions: [{ label: "Ask again", does: "reload" }, HOME],
      };
    case "notFound":
      return {
        card: "small",
        title: isWebinar ? "Webinar not found" : "Meeting not found",
        detail: "Check the link with whoever sent it.",
        actions: [HOME],
      };
    case "ended":
      return {
        card: "small",
        title: `This ${event} has ended`,
        detail: "You can join if the host starts it again.",
        actions: [{ label: "Try again", does: "reload" }, HOME],
      };
    case "failed":
      return {
        card: "small",
        title: "Couldn't join",
        detail: phase.reason,
        actions: [{ label: "Try again", does: "reload" }, HOME],
      };
  }
};
