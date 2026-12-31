export * from "@conclave/meeting-core/types";
export * from "@conclave/meeting-core/transcript-types";

export type ReconnectRecoveryPhase =
  | "waiting"
  | "connecting"
  | "joining"
  | "failed";

export interface PrejoinMediaHandoff {
  stream: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  skipMutedMicWarmup: boolean;
  isAudioOnly?: boolean;
}
