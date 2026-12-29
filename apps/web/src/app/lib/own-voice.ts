import {
  agreedCompaniesSchema,
  aiConsentRefusal,
  OWN_VOICE_COMPANIES,
} from "@conclave/meeting-core/ai-consent";
import { z } from "zod";

export const ownVoiceSchema = z.object({
  token: z.string().min(1),
  name: z.string().min(1),
  agreedCompanies: agreedCompaniesSchema.catch([]),
  wasAsked: z.boolean().optional(),
});
export type OwnVoice = z.infer<typeof ownVoiceSchema>;

export const mayUseOwnVoice = (voice: OwnVoice): boolean =>
  !aiConsentRefusal(OWN_VOICE_COMPANIES, voice.agreedCompanies);
