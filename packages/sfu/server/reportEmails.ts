import { z } from "zod";
import {
  REPORT_CONTACT_EMAIL,
  REPORT_REASON_LABELS,
  type ReportReason,
} from "@conclave/meeting-core/report";
import type {
  RecordedMessage,
  SeatedPerson,
} from "../config/classes/ReportEvidence.js";
import { CONCLAVE_BOT_USER_ID } from "./constants.js";
import { renderReportHtml, type ReportEmailRow } from "./email/reportTemplate.js";
import {
  resolveEmailWorkerConfig,
  sendEmailMessages,
  type EmailDelivery,
  type EmailMessage,
} from "./emailWorker.js";
import { isGuestUserKey } from "./identity.js";

export type MeetingReport = {
  submittedAt: number;
  roomCode: string;
  tenant: string;
  reason: ReportReason;
  details: string;
  reporter: SeatedPerson;
  subject:
    | { kind: "participant"; person: SeatedPerson }
    | { kind: "message"; message: RecordedMessage };
};

const ATTACHMENT_NAMES = {
  image: "Image",
  gif: "GIF",
  sticker: "Sticker",
  clip: "Video clip",
} as const;

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

const reportAddressSchema = z.email();

export const reportEmailAddress = (): string => {
  const configured = reportAddressSchema.safeParse(
    process.env.REPORT_EMAIL_ADDRESS?.trim(),
  );
  return configured.success ? configured.data : REPORT_CONTACT_EMAIL;
};

const sortOf = (person: SeatedPerson): string => {
  if (person.userId === CONCLAVE_BOT_USER_ID) return "Conclave AI";
  return isGuestUserKey(person.userKey) ? "guest" : "account";
};

const describe = (person: SeatedPerson): string =>
  `${person.displayName} (${person.userKey}), ${sortOf(person)}`;

const utc = (timestamp: number): string =>
  `${new Date(timestamp).toISOString().slice(0, 19).replace("T", " ")} UTC`;

const messageRows = (message: RecordedMessage): ReportEmailRow[] => [
  { label: "Message sent", value: utc(message.sentAt) },
  {
    label: "Message sent to",
    value: message.recipient
      ? `${describe(message.recipient)}, as a direct message`
      : "Everyone in the meeting",
  },
  ...(message.attachment
    ? [{ label: "Attachment", value: ATTACHMENT_NAMES[message.attachment] }]
    : []),
  ...(message.text ? [{ label: "Message", value: message.text }] : []),
];

export const buildReportEmailMessage = async (
  report: MeetingReport,
): Promise<EmailMessage> => {
  const { subject } = report;
  const reported =
    subject.kind === "participant" ? subject.person : subject.message.author;
  const heading = `Report: ${REPORT_REASON_LABELS[report.reason]}`;
  const rows: ReportEmailRow[] = [
    {
      label: "About",
      value: subject.kind === "participant" ? "A person" : "A message",
    },
    { label: "Reported person", value: describe(reported) },
    { label: "Reported by", value: describe(report.reporter) },
    { label: "Meeting code", value: report.roomCode },
    { label: "Tenant", value: report.tenant },
    { label: "Reported at", value: utc(report.submittedAt) },
    ...(subject.kind === "message" ? messageRows(subject.message) : []),
    ...(report.details
      ? [{ label: "Details from the reporter", value: report.details }]
      : []),
  ];
  return {
    to: { email: reportEmailAddress() },
    subject: `${heading} in ${report.roomCode}`,
    text: [
      heading,
      ...rows.map(({ label, value }) =>
        [`${label}:`, ...value.split(LINE_BREAK).map((line) => `  ${line}`)].join("\n"),
      ),
    ].join("\n\n"),
    html: await renderReportHtml({ heading, rows }),
    headers: { "X-Conclave-Email-Type": "report" },
  };
};

export const sendReportEmail = async (
  report: MeetingReport,
): Promise<EmailDelivery> => {
  const config = resolveEmailWorkerConfig();
  if (!config) {
    return { sent: false, error: "The email worker is not configured." };
  }
  return sendEmailMessages(config, [await buildReportEmailMessage(report)]);
};
