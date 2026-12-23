import {
  REPORT_SUBMIT_EVENT,
  reportRequestSchema,
  type ReportAck,
  type ReportTarget,
} from "@conclave/meeting-core/report";
import type { SeatedPerson } from "../../../config/classes/ReportEvidence.js";
import type { Room } from "../../../config/classes/Room.js";
import { Logger } from "../../../utilities/loggers.js";
import { hasSignedInAccount } from "../../apps/authority/identity.js";
import { sendReportEmail, type MeetingReport } from "../../reportEmails.js";
import type { ConnectionContext } from "../context.js";
import {
  msUntilToken,
  RATE_LIMITS,
  REPORT_LIMITS,
  takeToken,
} from "../rateLimit.js";
import { respond } from "./ack.js";

type ReportSubject = MeetingReport["subject"];

const findSubject = (
  room: Room,
  target: ReportTarget,
  reporter: SeatedPerson,
): ReportSubject | null => {
  if (target.kind === "participant") {
    const person = room.personForReport(target.userId);
    return person && { kind: "participant", person };
  }
  const message = room.messageForReport(target.messageId, reporter.userKey);
  return message && { kind: "message", message };
};

const personIn = (subject: ReportSubject): SeatedPerson =>
  subject.kind === "participant" ? subject.person : subject.message.author;

const identityOf = (room: Room, { userKey }: SeatedPerson): string =>
  room.guestIdentityOf(userKey) ?? userKey;

const tooManyReports = (retryAfterMs: number): ReportAck => ({
  error: "Too many reports",
  retryAfterMs,
});

export const registerReportHandlers = (context: ConnectionContext): void => {
  const { socket, state } = context;

  socket.on(
    REPORT_SUBMIT_EVENT,
    async (data: unknown, callback: (ack: ReportAck) => void) => {
      const room = context.currentRoom;
      const client = context.currentClient;
      const reporter = room && client ? room.personAtSeat(client.id) : null;
      if (!room || !client || !reporter) {
        respond(callback, { error: "Not in a room" });
        return;
      }

      const request = reportRequestSchema.safeParse(data);
      if (!request.success) {
        respond(callback, { error: "Invalid report" });
        return;
      }
      if (!takeToken(socket, "report", RATE_LIMITS.report)) {
        const wait = msUntilToken(socket, "report", RATE_LIMITS.report);
        respond(callback, tooManyReports(wait));
        return;
      }

      const { target, reason, details = "" } = request.data;
      const subject = findSubject(room, target, reporter);
      if (!subject) {
        respond(callback, {
          error:
            target.kind === "participant"
              ? "That person is not in this meeting"
              : "Message not found",
        });
        return;
      }
      const reporterIdentity = identityOf(room, reporter);
      const reported = personIn(subject);
      if (
        reported.userId === reporter.userId ||
        identityOf(room, reported) === reporterIdentity
      ) {
        respond(callback, { error: "You cannot report yourself" });
        return;
      }

      const kind = hasSignedInAccount(client) ? "account" : "guest";
      const allowed = state.reportLimits.takeAll(
        [
          [`person:${room.clientId}:${reporterIdentity}`, REPORT_LIMITS.person],
          [`room:${kind}:${room.channelId}`, REPORT_LIMITS.room],
          [`server:${kind}`, REPORT_LIMITS.server],
        ],
        Date.now(),
      );
      if (!allowed.ok) {
        respond(callback, tooManyReports(allowed.retryAfterMs));
        return;
      }

      const delivery = await sendReportEmail({
        submittedAt: Date.now(),
        roomCode: room.id,
        tenant: room.clientId,
        reason,
        details,
        reporter,
        subject,
      });
      if (!delivery.sent) {
        Logger.error(
          `A report from room ${room.id} was not sent: ${delivery.error}`,
        );
        respond(callback, { error: "The report was not sent" });
        return;
      }
      respond(callback, { ok: true });
    },
  );
};
