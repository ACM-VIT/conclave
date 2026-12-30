import {
  AI_PROVIDERS,
  getResponseProvider,
  getTranscriptTranscriptionProvider,
} from "@conclave/ai/models";
import type { RoomAiState } from "@conclave/ai/room";
import { resolveAiFeatureSettings } from "@conclave/ai/room-settings";
import {
  agreedCompaniesSchema,
  aiConsentCompanySchema,
  VOICE_ASSISTANT_COMPANIES,
  type AiConsentCompany as ConsentCompany,
} from "@conclave/meeting-core/ai-consent";
import type { TranscriptSessionState } from "@conclave/meeting-core/transcript-types";
import { z } from "zod";
import { CONCLAVE_ASSISTANT_GLOBAL_MODEL } from "./conclave-assistant";

export type { ConsentCompany };

const AI_USES = [
  "liveNotes",
  "minutes",
  "assistant",
  "voiceAssistant",
  "ownVoice",
  "gameQuestions",
  "gameAnswers",
  "chatImages",
] as const;
export type AiUse = (typeof AI_USES)[number];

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

export const selectedNotesCompanies = (
  session: NotesModels,
  room: NotesRoomAi,
): ConsentCompany[] => [
  ...liveNotesCompanies(session, room),
  ...liveNotesCompanies(nextNotesModels(session, room), room),
];

export const pickedNotesCompanies = (
  session: NotesModels,
  { before, after }: RoomAiChange,
): ConsentCompany[] => {
  const had = selectedNotesCompanies(session, before);
  return selectedNotesCompanies(session, after).filter((company) => !had.includes(company));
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

type AiConsentCopy = { title: string; text: string; accept: string; decline?: string };

export const aiConsentCopy = (
  use: AiUse,
  companies: readonly ConsentCompany[],
): AiConsentCopy => {
  const names = companyNames(companies);
  const copies: Record<AiUse, AiConsentCopy> = {
    liveNotes: {
      title: "Start live notes?",
      text: `Live notes send everyone's speech to ${names} to write captions, notes and minutes. Everyone in the meeting is told.`,
      accept: "Start Live Notes",
    },
    minutes: {
      title: "Update the minutes?",
      text: `The live notes go to ${names} to write the minutes.`,
      accept: "Continue",
    },
    assistant: {
      title: "Ask Conclave AI?",
      text: `Your question, the chat and the live notes go to ${names} to write the answer.`,
      accept: "Continue",
    },
    voiceAssistant: {
      title: "Start the voice assistant?",
      text: `It sends everyone's speech, names, chat and live notes to ${names}. Everyone in the meeting is told.`,
      accept: "Start Assistant",
    },
    ownVoice: {
      title: "Read this with your voice?",
      text: `${names} gets your text and reads it aloud with your voice.`,
      accept: "Continue",
      decline: "Standard Voice",
    },
    gameQuestions: {
      title: "Write questions with AI?",
      text: `Your topic goes to ${names} to write the questions.`,
      accept: "Continue",
    },
    gameAnswers: {
      title: "Let AI check your answers?",
      text: `Answers that are not on the game's list go to ${names} to be judged.`,
      accept: "Continue",
      decline: "Play Without",
    },
    chatImages: {
      title: "Send this image?",
      text: `${names} checks it for safety first.`,
      accept: "Send",
    },
  };
  return copies[use];
};

export const liveNotesNoticeText = (companies: readonly ConsentCompany[]): string =>
  `Live notes are on. What you say is sent to ${companyNames(companies)} to write captions and notes.`;

export const voiceAssistantNoticeText = `The voice assistant is on. What you say, your name, the chat and live notes are sent to ${companyNames(VOICE_ASSISTANT_COMPANIES)}.`;

const CONSENT_STORAGE_KEY = "conclave:ai-consent";
const companiesSchema = agreedCompaniesSchema.catch([]);
const consentSchema = z.record(z.enum(AI_USES), companiesSchema);
export type AiConsent = z.infer<typeof consentSchema>;

export const noAiConsent = (): AiConsent => consentSchema.parse({});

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

export const companiesAgreedFor = (use: AiUse, ...consents: AiConsent[]): ConsentCompany[] => [
  ...new Set(
    consents.flatMap((consent) =>
      use === "minutes" ? [...consent.liveNotes, ...consent.minutes] : consent[use],
    ),
  ),
];

export const saveAiConsent = (use: AiUse, companies: readonly ConsentCompany[]): void => {
  try {
    window.localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify(withAiConsent(readAiConsent(), use, companies)),
    );
  } catch {}
};

export type ToldCompanies = {
  startedAt: number;
  told: readonly ConsentCompany[];
  agreed: readonly ConsentCompany[];
};
const toldSchema = z.object({ startedAt: z.number(), told: companiesSchema, agreed: companiesSchema });
const toldStorageKey = (roomId: string) => `conclave:live-notes-told:${roomId}`;

export const readToldCompanies = (roomId: string, startedAt: number): ToldCompanies => {
  const nobody = { startedAt, told: [], agreed: [] };
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(toldStorageKey(roomId)) ?? "null");
    const saved = toldSchema.safeParse(stored).data;
    return saved?.startedAt === startedAt ? saved : nobody;
  } catch {
    return nobody;
  }
};

export const saveToldCompanies = (
  roomId: string,
  { startedAt, told, agreed }: ToldCompanies,
): void => {
  try {
    window.sessionStorage.setItem(toldStorageKey(roomId), JSON.stringify({ startedAt, told, agreed }));
  } catch {}
};

const GAME_ANSWERS_STORAGE_KEY = "conclave:game-answers";
const GAME_ANSWERS_KEPT_GAMES = 20;
const gameAnswersChoiceSchema = z.object({
  instanceId: z.string(),
  answers: z.partialRecord(aiConsentCompanySchema, z.boolean()),
});
const gameAnswersChoicesSchema = z.array(gameAnswersChoiceSchema).catch([]);
export type GameAnswersChoice = z.infer<typeof gameAnswersChoiceSchema>;

export const readGameAnswersChoices = (): GameAnswersChoice[] => {
  try {
    return gameAnswersChoicesSchema.parse(
      JSON.parse(window.sessionStorage.getItem(GAME_ANSWERS_STORAGE_KEY) ?? "null"),
    );
  } catch {
    return [];
  }
};

export const saveGameAnswersChoices = (choices: readonly GameAnswersChoice[]): void => {
  try {
    window.sessionStorage.setItem(
      GAME_ANSWERS_STORAGE_KEY,
      JSON.stringify(choices.slice(-GAME_ANSWERS_KEPT_GAMES)),
    );
  } catch {}
};

const TOLD_ASSISTANTS_STORAGE_KEY = "conclave:voice-assistant-told";
const toldAssistantsSchema = z.array(z.string()).catch([]);

export const readToldAssistants = (): string[] => {
  try {
    return toldAssistantsSchema.parse(
      JSON.parse(window.sessionStorage.getItem(TOLD_ASSISTANTS_STORAGE_KEY) ?? "null"),
    );
  } catch {
    return [];
  }
};

export const saveToldAssistants = (sessions: readonly string[]): void => {
  try {
    window.sessionStorage.setItem(TOLD_ASSISTANTS_STORAGE_KEY, JSON.stringify(sessions));
  } catch {}
};
