import type { OwnSeats } from "@conclave/meeting-core/own-seats";
import type { JoinMode } from "@conclave/meeting-core/types";

export * from "@conclave/meeting-core/types";
export * from "@conclave/meeting-core/transcript-types";

export interface JoinOptions {
  displayName?: string;
  isRecorder?: boolean;
  joinMode: JoinMode;
  webinarInviteCode?: string;
  meetingInviteCode?: string;
  ownSeats?: OwnSeats;
}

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
