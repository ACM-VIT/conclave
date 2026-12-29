import type { AiProvider } from "@conclave/ai/models";
import { z } from "zod";

export const AI_CONSENT_COMPANIES = [
  "sarvam",
  "openai",
  "anthropic",
  "cloudflare",
  "typesafe",
  "elevenlabs",
] as const satisfies readonly AiProvider[];

export const aiConsentCompanySchema = z.enum(AI_CONSENT_COMPANIES);
export type AiConsentCompany = z.infer<typeof aiConsentCompanySchema>;

export const VOICE_ASSISTANT_COMPANIES: AiConsentCompany[] = ["openai"];
export const OWN_VOICE_COMPANIES: AiConsentCompany[] = ["elevenlabs"];

export const agreedCompaniesSchema = z
  .array(aiConsentCompanySchema)
  .max(AI_CONSENT_COMPANIES.length);

export const AI_CONSENT_REQUIRED = "ai_consent_required";

export const aiConsentRefusalSchema = z.object({
  code: z.literal(AI_CONSENT_REQUIRED),
  companies: z.array(aiConsentCompanySchema).min(1),
});
export type AiConsentRefusal = z.infer<typeof aiConsentRefusalSchema>;

export const aiConsentRefusal = (
  companies: readonly AiConsentCompany[],
  agreedCompanies: unknown,
): AiConsentRefusal | null => {
  const agreed = agreedCompaniesSchema.safeParse(agreedCompanies).data ?? [];
  return companies.every((company) => agreed.includes(company))
    ? null
    : { code: AI_CONSENT_REQUIRED, companies: [...new Set(companies)] };
};

export const NOTES_CONSENT_REQUIRED = "consent.required";

export const notesConsentRefusalSchema = aiConsentRefusalSchema.extend({
  type: z.literal(NOTES_CONSENT_REQUIRED),
  request: z.enum([
    "session.start",
    "session.takeover",
    "session.resume",
    "minutes.refresh",
    "qa.ask",
  ]),
  requestId: z.string().optional(),
  notesStartedAt: z.number().nullable(),
});
export type NotesConsentRefusal = z.infer<typeof notesConsentRefusalSchema>;

export const NOTES_CONSENT_ACCEPTED = "consent.accepted";

export const notesConsentAcceptedSchema = z.object({
  type: z.literal(NOTES_CONSENT_ACCEPTED),
  companies: z.array(aiConsentCompanySchema).min(1),
  notesStartedAt: z.number(),
});
export type NotesConsentAccepted = z.infer<typeof notesConsentAcceptedSchema>;
