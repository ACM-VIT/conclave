import {
  AI_PROVIDERS,
  getResponseProvider,
  getTranscriptTranscriptionProvider,
} from "@conclave/ai/models";
import type { RoomAiState } from "@conclave/ai/room";
import { resolveAiFeatureSettings } from "@conclave/ai/room-settings";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import { z } from "zod";
import { CONCLAVE_ASSISTANT_GLOBAL_MODEL } from "./conclave-assistant";

const CONSENT_COMPANIES = ["sarvam", "openai", "anthropic"] as const;
export type ConsentCompany = (typeof CONSENT_COMPANIES)[number];
export type AiUse = "liveNotes" | "assistant";

type NotesRoomAi = Pick<RoomAiState, "assistantModel" | "features">;
export type NotesModels = Pick<TranscriptSessionState, "transcriptModel" | "qaModel">;

export const hasSeparateNotesProfiles = (room: NotesRoomAi | undefined): boolean =>
  Boolean(room?.features?.minutes || room?.features?.questions);

export const notesTextProfiles = (qaModel: string, room: NotesRoomAi | undefined) =>
  (["minutes", "questions"] as const).map((feature) => ({
    feature,
    settings: resolveAiFeatureSettings(
      {
        CONCLAVE_ASSISTANT_MODEL:
          feature === "minutes" && hasSeparateNotesProfiles(room)
            ? room?.assistantModel ?? undefined
            : qaModel,
      },
      feature,
      room?.features ?? {},
    ),
  }));

export const liveNotesCompanies = (
  { transcriptModel, qaModel }: NotesModels,
  room: NotesRoomAi | undefined,
): ConsentCompany[] => [
  ...new Set<ConsentCompany>([
    getTranscriptTranscriptionProvider(transcriptModel),
    ...notesTextProfiles(qaModel, room)
      .filter(({ settings }) => settings.enabled)
      .map(({ settings }) => getResponseProvider(settings.model)),
  ]),
];

export const companiesInUse = (
  { status, hearingModel, transcriptModel, qaModel }: TranscriptSessionState,
  room: NotesRoomAi | undefined,
): ConsentCompany[] => {
  const model = hearingModel ?? (status === "live" ? transcriptModel : null);
  return model ? liveNotesCompanies({ transcriptModel: model, qaModel }, room) : [];
};

export const nextNotesModels = (
  session: NotesModels,
  room: NotesRoomAi | undefined,
): NotesModels => ({
  transcriptModel: room?.features?.transcription?.model ?? session.transcriptModel,
  qaModel: room?.features?.questions?.model ?? session.qaModel,
});

export type RoomAiChange = { before: NotesRoomAi; after: NotesRoomAi };

export const chosenNotesCompanies = (
  session: NotesModels,
  changes: readonly RoomAiChange[],
): ConsentCompany[] => {
  const companies = (room: NotesRoomAi) => [
    ...liveNotesCompanies(session, room),
    ...liveNotesCompanies(nextNotesModels(session, room), room),
  ];
  return changes.flatMap(({ before, after }) => {
    const had = companies(before);
    return companies(after).filter((company) => !had.includes(company));
  });
};

export const notesQuestionCompanies = (
  session: NotesModels,
  room: NotesRoomAi | undefined,
): ConsentCompany[] =>
  notesTextProfiles(session.qaModel, room)
    .filter(({ feature }) => feature === "questions")
    .map(({ settings }) => getResponseProvider(settings.model));

export const assistantCompanies = (
  room: NotesRoomAi | undefined,
  chosenModel?: string,
): ConsentCompany[] => [
  getResponseProvider(
    room?.features?.assistant?.model ??
      chosenModel ??
      room?.assistantModel ??
      CONCLAVE_ASSISTANT_GLOBAL_MODEL,
  ),
];

export const companyNames = (companies: readonly ConsentCompany[]): string => {
  const names = companies.map((company) => AI_PROVIDERS[company].label);
  const last = names.at(-1) ?? "";
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${last}` : last;
};

export const aiConsentCopy = (use: AiUse, companies: readonly ConsentCompany[]) =>
  use === "liveNotes"
    ? {
        title: "Start live notes?",
        text: `Live notes send everyone's speech to ${companyNames(companies)} to write captions, notes and minutes. Everyone in the meeting is told.`,
        accept: "Start Live Notes",
      }
    : {
        title: "Ask Conclave AI?",
        text: `Your question, the chat and the live notes go to ${companyNames(companies)} to write the answer.`,
        accept: "Continue",
      };

export const liveNotesNoticeText = (companies: readonly ConsentCompany[]): string =>
  `Live notes are on. What you say is sent to ${companyNames(companies)} to write captions and notes.`;

const CONSENT_STORAGE_KEY = "conclave:ai-consent";
const companiesSchema = z.array(z.enum(CONSENT_COMPANIES)).catch([]);
const consentSchema = z.object({ liveNotes: companiesSchema, assistant: companiesSchema });
export type AiConsent = z.infer<typeof consentSchema>;

export const noAiConsent = (): AiConsent => ({ liveNotes: [], assistant: [] });

export const readAiConsent = (): AiConsent => {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(CONSENT_STORAGE_KEY) ?? "null");
    return consentSchema.safeParse(stored).data ?? noAiConsent();
  } catch {
    return noAiConsent();
  }
};

export const withAiConsent = (
  consent: AiConsent,
  use: AiUse,
  companies: readonly ConsentCompany[],
): AiConsent => ({ ...consent, [use]: [...new Set([...consent[use], ...companies])] });

export const saveAiConsent = (use: AiUse, companies: readonly ConsentCompany[]): void => {
  try {
    window.localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify(withAiConsent(readAiConsent(), use, companies)),
    );
  } catch {}
};

const toldSchema = z.object({ startedAt: z.number(), companies: companiesSchema });
const toldStorageKey = (roomId: string) => `conclave:live-notes-told:${roomId}`;

export const readToldCompanies = (roomId: string, startedAt: number): ConsentCompany[] => {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(toldStorageKey(roomId)) ?? "null");
    const told = toldSchema.safeParse(stored).data;
    return told?.startedAt === startedAt ? told.companies : [];
  } catch {
    return [];
  }
};

export const saveToldCompanies = (
  roomId: string,
  startedAt: number,
  companies: readonly ConsentCompany[],
): void => {
  try {
    window.sessionStorage.setItem(toldStorageKey(roomId), JSON.stringify({ startedAt, companies }));
  } catch {}
};
