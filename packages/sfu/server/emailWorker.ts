import { z } from "zod";
import { Logger } from "../utilities/loggers.js";

export type EmailAddress = {
  email: string;
  name?: string;
};

export type EmailAttachment = {
  filename: string;
  type: string;
  content: string;
  disposition?: "attachment" | "inline";
  contentId?: string;
};

export type EmailMessage = {
  to: EmailAddress;
  replyTo?: EmailAddress;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  attachments?: EmailAttachment[];
};

export type EmailWorkerConfig = {
  workerUrl: string;
  secret: string;
};

export type EmailDelivery =
  | { sent: true; sentAt: number }
  | { sent: false; error: string };

const MAX_EMAIL_WORKER_BODY_BYTES = 64 * 1024;
const DEFAULT_EMAIL_TIMEOUT_MS = 8000;

const acceptedSchema = z.object({ ok: z.literal(true) });
const refusalSchema = z.object({ error: z.string().min(1) });

export const resolveEmailWorkerConfig = (): EmailWorkerConfig | null => {
  const workerUrl =
    process.env.SCHEDULING_EMAIL_WORKER_URL?.trim() ||
    process.env.CLOUDFLARE_EMAIL_WORKER_URL?.trim() ||
    "";
  const secret =
    process.env.SCHEDULING_EMAIL_WORKER_SECRET?.trim() ||
    process.env.CLOUDFLARE_EMAIL_WORKER_SECRET?.trim() ||
    "";
  if (!workerUrl || !secret) return null;
  const normalizedWorkerUrl = workerUrl.replace(/\/$/, "");
  return {
    workerUrl: normalizedWorkerUrl.endsWith("/send-booking")
      ? normalizedWorkerUrl
      : `${normalizedWorkerUrl}/send-booking`,
    secret,
  };
};

const emailTimeoutMs = (): number => {
  const configured = Number(process.env.SCHEDULING_EMAIL_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_EMAIL_TIMEOUT_MS;
};

export const sendEmailMessages = async (
  config: EmailWorkerConfig,
  messages: EmailMessage[],
): Promise<EmailDelivery> => {
  const body = JSON.stringify({ messages });
  if (Buffer.byteLength(body, "utf8") > MAX_EMAIL_WORKER_BODY_BYTES) {
    return { sent: false, error: "Email payload is too large." };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), emailTimeoutMs());
  try {
    const response = await fetch(config.workerUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.secret}`,
        "Content-Type": "application/json",
      },
      body,
      signal: controller.signal,
    });
    const answer: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const refusal = refusalSchema.safeParse(answer);
      throw new Error(
        refusal.success
          ? refusal.data.error
          : response.statusText || "Email worker request failed.",
      );
    }
    if (!acceptedSchema.safeParse(answer).success) {
      throw new Error("Email worker did not confirm the email.");
    }
    return { sent: true, sentAt: Date.now() };
  } catch (error) {
    Logger.warn("Email delivery failed", error);
    if (error instanceof Error && error.name === "AbortError") {
      return { sent: false, error: "Email worker timed out." };
    }
    return {
      sent: false,
      error: (error as Error).message || "Email delivery failed.",
    };
  } finally {
    clearTimeout(timeout);
  }
};
