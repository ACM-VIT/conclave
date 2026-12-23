import { z } from "zod";

export const REPORT_SUBMIT_EVENT = "report:submit";

export const REPORT_CONTACT_EMAIL = "conclave@acmvit.in";

export const REPORT_DETAILS_MAX_LENGTH = 1000;

export const REPORT_REASONS = [
  "harassment",
  "hate",
  "sexual",
  "violence",
  "spam",
  "other",
] as const;

export const reportReasonSchema = z.enum(REPORT_REASONS);
export type ReportReason = z.infer<typeof reportReasonSchema>;

export const REPORT_REASON_LABELS: Readonly<Record<ReportReason, string>> = {
  harassment: "Harassment or bullying",
  hate: "Hate",
  sexual: "Sexual content",
  violence: "Violence or threats",
  spam: "Spam or scam",
  other: "Something else",
};

export const reportTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("participant"),
    userId: z.string().min(1).max(512),
  }),
  z.strictObject({
    kind: z.literal("message"),
    messageId: z.string().min(1).max(128),
  }),
]);
export type ReportTarget = z.infer<typeof reportTargetSchema>;

export const reportRequestSchema = z.strictObject({
  target: reportTargetSchema,
  reason: reportReasonSchema,
  details: z.string().trim().max(REPORT_DETAILS_MAX_LENGTH).optional(),
});
export type ReportRequest = z.infer<typeof reportRequestSchema>;

const reportSentSchema = z.strictObject({ ok: z.literal(true) });

export const reportAckSchema = z.union([
  reportSentSchema,
  z.strictObject({
    error: z.string(),
    retryAfterMs: z.number().nonnegative().optional(),
  }),
]);
export type ReportAck = z.infer<typeof reportAckSchema>;

export const reportWasSent = (answer: unknown): boolean =>
  reportSentSchema.safeParse(answer).success;
