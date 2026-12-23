import {
  REPORT_SUBMIT_EVENT,
  reportWasSent,
  type ReportReason,
  type ReportRequest,
} from "@conclave/meeting-core/report";
import type { Socket } from "socket.io-client";
import { CONCLAVE_ASSISTANT_USER_ID } from "./conclave-assistant";
import { emitWithAckTimeout } from "./socket-ack";

const REPORT_ACK_TIMEOUT_MS = 15_000;

export type ReportSubject = {
  userId: string;
  name: string;
  messageId?: string;
};

export const isAssistantSubject = (subject: ReportSubject): boolean =>
  subject.userId === CONCLAVE_ASSISTANT_USER_ID;

export const reportTitle = (subject: ReportSubject): string =>
  subject.messageId ? "Report message" : `Report ${subject.name}`;

export const reportDisclosure = (subject: ReportSubject): string => {
  if (isAssistantSubject(subject)) {
    return "We send this to the Conclave team with the meeting code and your name and account details. The message is included.";
  }
  const disclosure = `We send this to the Conclave team with the meeting code and both people's names and account details. ${subject.name} is not told.`;
  return subject.messageId ? `${disclosure} The message is included.` : disclosure;
};

export const reportRequest = (
  subject: ReportSubject,
  reason: ReportReason,
  details: string,
): ReportRequest => ({
  target: subject.messageId
    ? { kind: "message", messageId: subject.messageId }
    : { kind: "participant", userId: subject.userId },
  reason,
  ...(details.trim() ? { details: details.trim() } : {}),
});

export const submitReport = (
  socket: Socket | null,
  request: ReportRequest,
): Promise<boolean> => {
  if (!socket?.connected) return Promise.resolve(false);
  return new Promise((resolve) => {
    emitWithAckTimeout(
      socket,
      REPORT_ACK_TIMEOUT_MS,
      () => resolve(false),
      REPORT_SUBMIT_EVENT,
      request,
      (answer: unknown) => resolve(reportWasSent(answer)),
    );
  });
};
