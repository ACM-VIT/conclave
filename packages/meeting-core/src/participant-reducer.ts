import type {
  Participant,
  ParticipantConnectionStatus,
  ProducerType,
} from "./types";

export type ParticipantAction =
  | {
      type: "ADD_PARTICIPANT";
      userId: string;
      stayId?: string;
      addIfMissing?: boolean;
      reviveIfPresent?: boolean;
    }
  | { type: "REMOVE_PARTICIPANT"; userId: string }
  | { type: "REPLACE_PARTICIPANT"; userId: string; replacedBy: string }
  | { type: "MARK_LEAVING"; userId: string }
  | {
      type: "UPDATE_STREAM";
      userId: string;
      kind: "audio" | "video";
      streamType: ProducerType;
      stream: MediaStream | null;
      producerId: string;
    }
  | {
      type: "UPDATE_MUTED";
      userId: string;
      muted: boolean;
      addIfMissing?: boolean;
    }
  | {
      type: "UPDATE_CAMERA_OFF";
      userId: string;
      cameraOff: boolean;
      addIfMissing?: boolean;
    }
  | {
      type: "UPDATE_VIDEO_ADAPTIVE_PAUSED";
      userId: string;
      producerId: string;
      adaptivelyPaused: boolean;
    }
  | { type: "UPDATE_HAND_RAISED"; userId: string; raised: boolean }
  | {
      type: "UPDATE_CONNECTION_STATUS";
      userId: string;
      status: ParticipantConnectionStatus | null;
    }
  | { type: "CLEAR_ALL" };

const createParticipantWithoutMedia = (
  userId: string
): Participant => ({
  userId,
  videoStream: null,
  audioStream: null,
  screenShareStream: null,
  screenShareAudioStream: null,
  audioProducerId: null,
  videoProducerId: null,
  screenShareProducerId: null,
  screenShareAudioProducerId: null,
  isMuted: true,
  isCameraOff: true,
  isVideoAdaptivelyPaused: false,
  isHandRaised: false,
});

const withParticipant = (
  state: Map<string, Participant>,
  userId: string,
  participant: Participant
): Map<string, Participant> => {
  const next = new Map(state);
  next.set(userId, participant);
  return next;
};

export function participantReducer(
  state: Map<string, Participant>,
  action: ParticipantAction
): Map<string, Participant> {
  switch (action.type) {
    case "ADD_PARTICIPANT": {
      const existing = state.get(action.userId);
      if (existing) {
        if (
          action.addIfMissing === false &&
          existing.isLeaving &&
          !action.reviveIfPresent
        ) {
          return state;
        }
        const stayId = action.stayId ?? existing.stayId;
        if (!existing.isLeaving) {
          return stayId === existing.stayId
            ? state
            : withParticipant(state, action.userId, { ...existing, stayId });
        }
        return withParticipant(state, action.userId, {
          ...existing,
          stayId,
          isLeaving: false,
          connectionStatus: undefined,
        });
      }
      if (action.addIfMissing === false) return state;
      return withParticipant(state, action.userId, {
        ...createParticipantWithoutMedia(action.userId),
        stayId: action.stayId,
      });
    }
    case "REMOVE_PARTICIPANT": {
      if (!state.has(action.userId)) return state;
      const next = new Map(state);
      next.delete(action.userId);
      return next;
    }
    case "REPLACE_PARTICIPANT": {
      const replaced = state.get(action.userId);
      if (!replaced) return state;
      const seated = state.get(action.replacedBy);
      const successor: Participant = {
        ...(seated ?? createParticipantWithoutMedia(action.replacedBy)),
        replaces: [...(seated?.replaces ?? []), ...(replaced.replaces ?? []), action.userId],
      };
      const standsAt = seated ? action.replacedBy : action.userId;
      const next = new Map<string, Participant>();
      for (const [userId, participant] of state) {
        if (userId === standsAt) next.set(successor.userId, successor);
        else if (userId !== action.userId) next.set(userId, participant);
      }
      return next;
    }
    case "MARK_LEAVING": {
      const participant = state.get(action.userId);
      if (!participant || participant.isLeaving) return state;
      return withParticipant(state, action.userId, {
        ...participant,
        isLeaving: true,
      });
    }
    case "UPDATE_STREAM": {
      const existingParticipant = state.get(action.userId);
      if (!action.stream) {
        if (!existingParticipant) return state;
        const currentProducerId =
          action.streamType === "screen"
            ? action.kind === "video"
              ? existingParticipant.screenShareProducerId
              : existingParticipant.screenShareAudioProducerId
            : action.kind === "video"
              ? existingParticipant.videoProducerId
              : existingParticipant.audioProducerId;
        if (currentProducerId && currentProducerId !== action.producerId) {
          return state;
        }
      }

      const participant =
        existingParticipant || createParticipantWithoutMedia(action.userId);
      const updated = { ...participant };

      if (action.streamType === "screen") {
        if (action.kind === "video") {
          updated.screenShareStream = action.stream;
          updated.screenShareProducerId = action.stream
            ? action.producerId
            : null;
        } else if (action.kind === "audio") {
          updated.screenShareAudioStream = action.stream;
          updated.screenShareAudioProducerId = action.stream
            ? action.producerId
            : null;
        }
      } else if (action.kind === "video") {
        updated.videoStream = action.stream;
        updated.videoProducerId = action.stream ? action.producerId : null;
        updated.isVideoAdaptivelyPaused = false;
        if (action.stream) updated.isCameraOff = false;
      } else if (action.kind === "audio") {
        updated.audioStream = action.stream;
        updated.audioProducerId = action.stream ? action.producerId : null;
        if (action.stream) updated.isMuted = false;
      }

      if (
        state.has(action.userId) &&
        updated.videoStream === participant.videoStream &&
        updated.videoProducerId === participant.videoProducerId &&
        updated.audioStream === participant.audioStream &&
        updated.audioProducerId === participant.audioProducerId &&
        updated.screenShareStream === participant.screenShareStream &&
        updated.screenShareProducerId === participant.screenShareProducerId &&
        updated.screenShareAudioStream === participant.screenShareAudioStream &&
        updated.screenShareAudioProducerId ===
          participant.screenShareAudioProducerId &&
        updated.isCameraOff === participant.isCameraOff &&
        updated.isVideoAdaptivelyPaused ===
          participant.isVideoAdaptivelyPaused &&
        updated.isMuted === participant.isMuted
      ) {
        return state;
      }
      return withParticipant(state, action.userId, updated);
    }
    case "UPDATE_MUTED": {
      const participant = state.get(action.userId);
      if (!participant && action.addIfMissing === false) return state;
      if (participant && participant.isMuted === action.muted) return state;
      return withParticipant(state, action.userId, {
        ...(participant || createParticipantWithoutMedia(action.userId)),
        isMuted: action.muted,
      });
    }
    case "UPDATE_CAMERA_OFF": {
      const participant = state.get(action.userId);
      if (!participant && action.addIfMissing === false) return state;
      const nextVideoAdaptivelyPaused =
        action.cameraOff ? false : participant?.isVideoAdaptivelyPaused ?? false;
      if (
        participant &&
        participant.isCameraOff === action.cameraOff &&
        participant.isVideoAdaptivelyPaused === nextVideoAdaptivelyPaused
      ) {
        return state;
      }
      return withParticipant(state, action.userId, {
        ...(participant || createParticipantWithoutMedia(action.userId)),
        isCameraOff: action.cameraOff,
        isVideoAdaptivelyPaused: nextVideoAdaptivelyPaused,
      });
    }
    case "UPDATE_VIDEO_ADAPTIVE_PAUSED": {
      const participant = state.get(action.userId);
      if (!participant || participant.videoProducerId !== action.producerId) {
        return state;
      }
      const nextVideoAdaptivelyPaused =
        action.adaptivelyPaused &&
        !participant.isCameraOff &&
        Boolean(participant.videoStream);
      if (participant.isVideoAdaptivelyPaused === nextVideoAdaptivelyPaused) {
        return state;
      }
      return withParticipant(state, action.userId, {
        ...participant,
        isVideoAdaptivelyPaused: nextVideoAdaptivelyPaused,
      });
    }
    case "UPDATE_HAND_RAISED": {
      const participant = state.get(action.userId);
      if (participant && participant.isHandRaised === action.raised) {
        return state;
      }
      return withParticipant(state, action.userId, {
        ...(participant || createParticipantWithoutMedia(action.userId)),
        isHandRaised: action.raised,
      });
    }
    case "UPDATE_CONNECTION_STATUS": {
      const participant = state.get(action.userId);
      if (!participant && !action.status) return state;

      const previous = participant?.connectionStatus;
      const previousDowntimeMs =
        previous?.state === "reconnected" ? previous.downtimeMs : undefined;
      const nextDowntimeMs =
        action.status?.state === "reconnected"
          ? action.status.downtimeMs
          : undefined;
      if (
        previous?.state === action.status?.state &&
        previous?.reason === action.status?.reason &&
        previousDowntimeMs === nextDowntimeMs
      ) {
        return state;
      }
      return withParticipant(state, action.userId, {
        ...(participant || createParticipantWithoutMedia(action.userId)),
        connectionStatus: action.status ?? undefined,
        isLeaving:
          action.status?.state === "reconnecting" ? false : participant?.isLeaving,
      });
    }
    case "CLEAR_ALL": {
      return state.size === 0 ? state : new Map<string, Participant>();
    }
    default:
      return state;
  }
}
