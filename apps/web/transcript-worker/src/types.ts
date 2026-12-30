import type { AiEnvironment } from "@conclave/ai/models";
import type {
  TranscriptMinutesSnapshot,
  TranscriptSegment,
  TranscriptServiceVersion,
  TranscriptSpeaker,
  TranscriptSessionState,
  TranscriptSessionStatus,
  TranscriptTokenCapabilities,
  TranscriptTransportMode,
} from "@conclave/meeting-core/transcript-types";
import type { TranscriptRateLimitState } from "./rate-limit";

export interface Env extends AiEnvironment {
  TRANSCRIPT_ROOM: DurableObjectNamespace;
  CF_VERSION_METADATA?: Partial<TranscriptServiceVersion>;
  TRANSCRIPT_TOKEN_SECRET: string;
  TRANSCRIPT_ALLOWED_ORIGIN?: string;
  TRANSCRIPT_IDLE_TTL_MS?: string;
  TRANSCRIPT_RECOVERY_RETENTION_MS?: string;
  TRANSCRIPT_MAX_SEGMENTS?: string;
  TRANSCRIPT_TRANSCRIPTION_LANGUAGE?: string;
  TRANSCRIPT_TRANSCRIPTION_LOCALE?: string;
  TRANSCRIPT_TRANSCRIPTION_PROMPT?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_REALTIME_URL?: string;
  OPENAI_RESPONSES_URL?: string;
  CLOUDFLARE_AI_GATEWAY_OPENAI_URL?: string;
  SARVAM_API_KEY?: string;
  SARVAM_STT_WS_URL?: string;
  TRANSCRIPT_SARVAM_LANGUAGE_CODE?: string;
  TRANSCRIPT_SARVAM_MODE?: string;
}

export type TranscriptTokenPayload = {
  aud?: string;
  exp?: number;
  sub?: string;
  iss?: string;
  sfuUrl?: string;
  tokenUse?: string;
  userId?: string;
  displayName?: string;
  roomId?: string;
  clientId?: string;
  channelId?: string;
  connectionId?: string;
  sessionStatus?: TranscriptSessionStatus;
  transportMode?: TranscriptTransportMode;
  isAdmin?: boolean;
  isHost?: boolean;
  capabilities?: Partial<TranscriptTokenCapabilities>;
};

export type Viewer = {
  sfuUrl?: string;
  id: string;
  socket: WebSocket;
  userId: string;
  displayName: string;
  clientId?: string;
  channelId?: string;
  capabilities: TranscriptTokenCapabilities;
  connectedAt: number;
  rateLimits: TranscriptRateLimitState;
};

export type StoredTranscriptSession = Omit<TranscriptSessionState, "hearingModel">;

export type PersistedSnapshot = {
  lastActivityAt?: number;
  session: StoredTranscriptSession;
  segments: TranscriptSegment[];
  minutes: TranscriptMinutesSnapshot;
  minutesCompactedAt?: number;
  sequence: number;
  serviceVersion?: TranscriptServiceVersion;
  transcriptionConfig?: PersistedTranscriptionConfig;
  providerLanguage?: string;
  usesRoomSettings?: boolean;
};

export type PersistedTranscriptionConfig = {
  language: string;
  languageChosen?: boolean;
  delay: string;
  locale: string;
};

type NeedsConsent = {
  agreedCompanies?: unknown;
  notesStartedAt?: unknown;
};

export type ClientEnvelope =
  | (NeedsConsent & {
      type: "session.start" | "session.takeover";
      apiKey?: string;
      assistantApiKey?: string;
      transcriptModel?: string;
      qaModel?: string;
      transportMode?: TranscriptTransportMode;
      language?: string | null;
      providerLanguage?: string;
      delay?: string;
      requestId?: string;
    })
  | { type: "session.stop" }
  | { type: "session.relayFailed"; message?: string }
  | { type: "session.pause" }
  | (NeedsConsent & { type: "session.resume" })
  | {
      type: "audio.chunk";
      audio?: string;
      speaker?: Partial<TranscriptSpeaker>;
    }
  | { type: "audio.commit"; speaker?: Partial<TranscriptSpeaker> }
  | { type: "audio.clear"; speaker?: Partial<TranscriptSpeaker> }
  | (NeedsConsent & {
      type: "qa.ask";
      id?: string;
      question?: string;
      model?: string;
    })
  | (NeedsConsent & { type: "minutes.refresh" })
  | { type: "export.snapshot" }
  | { type: "relay.ping"; id?: string }
  | { type: "relay.handoff.prepare"; id?: string };

export type SessionStartEnvelope = Extract<
  ClientEnvelope,
  { type: "session.start" | "session.takeover" }
>;

export type QaAskEnvelope = Extract<ClientEnvelope, { type: "qa.ask" }>;

export type SessionResumeEnvelope = Extract<ClientEnvelope, { type: "session.resume" }>;

export type MinutesRefreshEnvelope = Extract<ClientEnvelope, { type: "minutes.refresh" }>;
