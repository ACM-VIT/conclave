"use client";

import {
  useCallback,
  useReducer,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from "react";
import type { WaitingRoomStatus } from "@conclave/meeting-core/waiting-room";
import { setDeviceOff, type DeviceIntentStore } from "../lib/device-intent";
import { participantReducer } from "../lib/participant-reducer";
import { clampMeetVolume, DEFAULT_MEET_VOLUME } from "../lib/meet-volume";
import type {
  AdminNoticeNotification,
  ConnectionState,
  MeetError,
  MeetingConfigSnapshot,
  Participant,
  WebinarConfigSnapshot,
  WebinarHandQueueEntry,
  WebinarQaEntry,
} from "../lib/types";

interface UseMeetStateOptions {
  initialRoomId?: string;
  deviceIntents: DeviceIntentStore;
}

export function useMeetState({ initialRoomId, deviceIntents }: UseMeetStateOptions) {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("disconnected");
  const [roomId, setRoomId] = useState(initialRoomId ?? "default-room");
  const intents = useSyncExternalStore(
    deviceIntents.subscribe,
    deviceIntents.get,
    deviceIntents.get,
  );
  const isMuted = !intents.audio.chosen;
  const isCameraOff = !intents.video.chosen;
  const setIsMuted = useCallback(
    (next: SetStateAction<boolean>) => setDeviceOff(deviceIntents, "audio", next),
    [deviceIntents],
  );
  const setIsCameraOff = useCallback(
    (next: SetStateAction<boolean>) => setDeviceOff(deviceIntents, "video", next),
    [deviceIntents],
  );
  const [isPublishingJoinMedia, setIsPublishingJoinMedia] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isHandRaised, setIsHandRaised] = useState(false);
  const [activeScreenShareId, setActiveScreenShareId] = useState<string | null>(
    null,
  );
  const [participants, dispatchParticipants] = useReducer(
    participantReducer,
    new Map<string, Participant>(),
  );
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [activeSpeakerId, setActiveSpeakerId] = useState<string | null>(null);
  const [meetError, setMeetError] = useState<MeetError | null>(null);
  const [mediaError, setMediaError] = useState<MeetError | null>(null);
  const [waitingRoom, setWaitingRoom] = useState<WaitingRoomStatus | null>(null);
  const [pendingUsers, setPendingUsers] = useState<Map<string, string>>(
    new Map(),
  );
  const [isParticipantsOpen, setIsParticipantsOpen] = useState(false);
  const [isRoomLocked, setIsRoomLocked] = useState(false);
  const [isNoGuests, setIsNoGuests] = useState(false);
  const [isChatLocked, setIsChatLocked] = useState(false);
  const [isTtsDisabled, setIsTtsDisabled] = useState(false);
  const [isDmEnabled, setIsDmEnabled] = useState(true);
  const [areImageAttachmentsEnabled, setAreImageAttachmentsEnabled] =
    useState(true);
  const [isReactionsDisabled, setIsReactionsDisabled] = useState(false);
  const [isParticipantUnmuteAllowed, setIsParticipantUnmuteAllowed] =
    useState(true);
  const [isParticipantScreenShareAllowed, setIsParticipantScreenShareAllowed] =
    useState(true);
  const [isParticipantVideoAllowed, setIsParticipantVideoAllowed] =
    useState(true);
  const [isBrowserAudioMuted, setIsBrowserAudioMuted] = useState(false);
  const [meetVolume, setMeetVolumeValue] = useState(DEFAULT_MEET_VOLUME);
  const setMeetVolume = useCallback((value: SetStateAction<number>) => {
    setMeetVolumeValue((current) =>
      clampMeetVolume(
        typeof value === "function" ? value(current) : value,
      ),
    );
  }, []);
  const [hostUserId, setHostUserId] = useState<string | null>(null);
  const [hostUserIds, setHostUserIds] = useState<string[]>([]);
  const [ownerUserIds, setOwnerUserIds] = useState<string[]>([]);
  const [isNetworkOffline, setIsNetworkOffline] = useState(false);
  const [meetingConfig, setMeetingConfig] = useState<MeetingConfigSnapshot>({
    requiresInviteCode: false,
  });
  const [webinarConfig, setWebinarConfig] =
    useState<WebinarConfigSnapshot | null>(null);
  const [webinarRole, setWebinarRole] = useState<
    "attendee" | "participant" | "host" | null
  >(null);
  const [webinarLink, setWebinarLink] = useState<string | null>(null);
  const [webinarSpeakerUserId, setWebinarSpeakerUserId] = useState<string | null>(
    null,
  );
  // The old events' Q&A list for this connection, null until it is sent one.
  const [webinarQaEntries, setWebinarQaEntries] = useState<
    WebinarQaEntry[] | null
  >(null);
  const [webinarQaListFromThisConnection, setWebinarQaListFromThisConnection] =
    useState(false);
  const [webinarHandQueue, setWebinarHandQueue] = useState<
    WebinarHandQueueEntry[]
  >([]);
  const [isWebinarHandRaised, setIsWebinarHandRaised] = useState(false);
  const [webinarStageInvite, setWebinarStageInvite] = useState<{
    promotedByName?: string;
    rejoinRoomId: string;
  } | null>(null);
  const [serverRestartNotice, setServerRestartNotice] = useState<string | null>(
    null,
  );
  const [adminNotice, setAdminNotice] =
    useState<AdminNoticeNotification | null>(null);

  return {
    connectionState,
    setConnectionState,
    isPublishingJoinMedia,
    setIsPublishingJoinMedia,
    roomId,
    setRoomId,
    isMuted,
    setIsMuted,
    isCameraOff,
    setIsCameraOff,
    isScreenSharing,
    setIsScreenSharing,
    isHandRaised,
    setIsHandRaised,
    activeScreenShareId,
    setActiveScreenShareId,
    participants,
    dispatchParticipants,
    localStream,
    setLocalStream,
    activeSpeakerId,
    setActiveSpeakerId,
    meetError,
    setMeetError,
    mediaError,
    setMediaError,
    waitingRoom,
    setWaitingRoom,
    pendingUsers,
    setPendingUsers,
    isParticipantsOpen,
    setIsParticipantsOpen,
    isRoomLocked,
    setIsRoomLocked,
    isNoGuests,
    setIsNoGuests,
    isChatLocked,
    setIsChatLocked,
    isTtsDisabled,
    setIsTtsDisabled,
    isDmEnabled,
    setIsDmEnabled,
    areImageAttachmentsEnabled,
    setAreImageAttachmentsEnabled,
    isReactionsDisabled,
    setIsReactionsDisabled,
    isParticipantUnmuteAllowed,
    setIsParticipantUnmuteAllowed,
    isParticipantVideoAllowed,
    setIsParticipantVideoAllowed,
    isParticipantScreenShareAllowed,
    setIsParticipantScreenShareAllowed,
    isBrowserAudioMuted,
    setIsBrowserAudioMuted,
    meetVolume,
    setMeetVolume,
    hostUserId,
    setHostUserId,
    hostUserIds,
    setHostUserIds,
    ownerUserIds,
    setOwnerUserIds,
    isNetworkOffline,
    setIsNetworkOffline,
    meetingConfig,
    setMeetingConfig,
    webinarConfig,
    setWebinarConfig,
    webinarRole,
    setWebinarRole,
    webinarLink,
    setWebinarLink,
    webinarSpeakerUserId,
    webinarQaEntries,
    setWebinarQaEntries,
    webinarQaListFromThisConnection,
    setWebinarQaListFromThisConnection,
    webinarHandQueue,
    setWebinarHandQueue,
    isWebinarHandRaised,
    setIsWebinarHandRaised,
    webinarStageInvite,
    setWebinarStageInvite,
    setWebinarSpeakerUserId,
    serverRestartNotice,
    setServerRestartNotice,
    adminNotice,
    setAdminNotice,
  };
}
