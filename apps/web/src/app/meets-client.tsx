"use client";

import { useSharedVoiceStart, type VoiceKey } from "./hooks/useSharedVoiceStart";

import { VOICE_ASSISTANT_COMPANIES } from "@conclave/meeting-core/ai-consent";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { AudioLines, NotebookText } from "lucide-react";
import { isDevicePublishing, retryFailedMediaDevices } from "./lib/media-retry";
import { fillEmptySlots } from "./lib/media-acquisition";
import { deviceClaims } from "./lib/device-claim";
import { publishIntent } from "./lib/device-intent";
import { HOTKEYS } from "./lib/hotkeys";
import type { Socket } from "socket.io-client";
import type { ReportRequest } from "@conclave/meeting-core/report";
import { SFU_EVENTS } from "@conclave/meeting-core/sfu-events";
import type { RoomInfo } from "@/lib/sfu-types";
import { useSession } from "@/lib/auth-client";
import { publicName, UNNAMED_PARTICIPANT } from "@conclave/meeting-core/public-name";
import { readJoinTokenUserKey } from "./lib/join-token-identity";
import type { AskForJoinInfo } from "./lib/join-info-request";
import { shouldRetainMeetingSurface } from "./lib/meeting-surface-policy";
import {
  AppsProvider,
  AuthorityProvider,
  GameProvider,
} from "@conclave/apps-sdk";
import { devPlaygroundApp } from "@conclave/apps-sdk/dev-playground/web";
import { watchApp } from "@conclave/apps-sdk/watch/web";
import { wheelApp } from "@conclave/apps-sdk/wheel/web";
import { whiteboardApp } from "@conclave/apps-sdk/whiteboard/web";
import MeetsErrorBanner from "./components/MeetsErrorBanner";
import MeetsHeader from "./components/MeetsHeader";
import MeetsMainContent from "./components/MeetsMainContent";
import MeetsWaitingScreen from "./components/MeetsWaitingScreen";
import MeetingEnterOverlay from "./components/MeetingEnterOverlay";
import MeetingOutcomeScreen from "./components/MeetingOutcomeScreen";
import AiConsentDialog from "./components/AiConsentDialog";
import GameAnswersConsent from "./components/games/GameAnswersConsent";
import InCallNoticeCard from "./components/InCallNoticeCard";
import PersonSafetyProvider from "./components/PersonSafety";
import {
  reconnectEndedCall,
  type CallOutcome,
  type CallOutcomeKind,
} from "./lib/call-outcome";
import { telemetry } from "./lib/telemetry";

const MEETING_APPS =
  process.env.NODE_ENV === "development"
    ? [whiteboardApp, watchApp, wheelApp, devPlaygroundApp]
    : [whiteboardApp, watchApp, wheelApp];

import { useMeetAudioActivity } from "./hooks/useMeetAudioActivity";
import { useMeetChat, type ConclaveAssistantContext } from "./hooks/useMeetChat";
import { formatTranscriptForAssistant } from "./lib/conclave-assistant";
import { useMeetDisplayName } from "./hooks/useMeetDisplayName";
import { useMeetHandRaise } from "./hooks/useMeetHandRaise";
import { useMeetHandRaiseSound } from "./hooks/useMeetHandRaiseSound";
import { useMeetLifecycle } from "./hooks/useMeetLifecycle";
import {
  useMeetMedia,
  type ProducerTransportEnsureOptions,
  type ScreenShareRepublishOptions,
} from "./hooks/useMeetMedia";
import { useMeetMediaSettings } from "./hooks/useMeetMediaSettings";
import { useLocalCameraPreview } from "./hooks/useLocalCameraPreview";
import { useMeetPictureInPicture } from "./hooks/useMeetPictureInPicture";
import { useMeetPopout } from "./hooks/useMeetPopout";
import { useMeetReactions } from "./hooks/useMeetReactions";
import { useMeetRefs } from "./hooks/useMeetRefs";
import { useMeetRooms } from "./hooks/useMeetRooms";
import { useMeetSocket, type RemoteCallEnding } from "./hooks/useMeetSocket";
import { useMeetState } from "./hooks/useMeetState";
import { useRoomAi, type RoomAiController } from "./hooks/useRoomAi";
import { useMeetTts } from "./hooks/useMeetTts";
import { useOwnVoice } from "./hooks/useOwnVoice";
import { mayUseOwnVoice } from "./lib/own-voice";
import { useWebcamReceiverCapacityProof } from "./hooks/useWebcamReceiverCapacityProof";
import { useWeakUplinkCamera } from "./hooks/useWeakUplinkCamera";
import { useWebcamTopLayerDemand } from "./hooks/useWebcamTopLayerDemand";
import { selectActiveWebcamReceiverCapacityProof } from "./lib/webcam-receiver-capacity-proof";
import { useMeetingTranscript } from "./hooks/useMeetingTranscript";
import { MeetVolumeProvider } from "./hooks/useMeetVolume";
import { useAiConsent } from "./hooks/useAiConsent";
import { useGameAiConsent } from "./hooks/useGameAiConsent";
import { useHiddenSenders } from "./hooks/useHiddenSenders";
import { useLiveNotesNotice } from "./hooks/useLiveNotesNotice";
import {
  companiesInUse,
  liveNotesNoticeText,
  selectedNotesCompanies,
  voiceAssistantNoticeText,
} from "./lib/ai-consent";
import { messagesFromShownSenders } from "./lib/hidden-senders";
import { submitReport } from "./lib/report";
import {
  useBandwidthHeavyPreloadDeferred,
} from "./hooks/useBandwidthHeavyPreloadDeferred";
import {
  useAdaptiveConsumerPreferences,
  type AdaptiveConsumerPreferencesDebugSnapshot,
  type AdaptiveConsumerVideoPauseStateChange,
} from "./hooks/useAdaptiveConsumerPreferences";
import {
  useAdaptivePublishQuality,
  type AdaptivePublishQualityDebugSnapshot,
} from "./hooks/useAdaptivePublishQuality";
import {
  useConnectionQuality,
  type ConnectionQualityStats,
} from "./hooks/useConnectionQuality";
import { useCallQualityMetrics } from "./hooks/useCallQualityMetrics";
import { useIsMobile } from "./hooks/useIsMobile";
import { usePrewarmSocket } from "./hooks/usePrewarmSocket";
import { useEarlyConnections } from "./hooks/useEarlyConnections";
import {
  createProducerTransportNetworkProfileSetter,
  PRODUCER_TRANSPORT_PROFILE_ACK_TIMEOUT_MS,
} from "./lib/producer-transport-network-profile";
import { useScreenWakeLock } from "./hooks/useScreenWakeLock";
import { useMeetingAddress } from "./hooks/useMeetingAddress";
import { isKnocking, settledConnectionState } from "./lib/knocking";
import { useSharedBrowser } from "./hooks/useSharedBrowser";
import { useVoiceAgentParticipant } from "./hooks/useVoiceAgentParticipant";
import { useVoiceAssistantNotice } from "./hooks/useVoiceAssistantNotice";
import VoiceAgentDialog from "./components/VoiceAgentDialog";
import {
  clearStoredVoiceAgentKey,
  storeVoiceAgentKey,
} from "./lib/voice-agent-key";
import type {
  ChatMessage,
  JoinMode,
  MeetError,
  PrejoinMediaHandoff,
} from "./lib/types";
import { getTtsMessageText } from "./lib/chat-commands";
import {
  readStoredMeetViewSettings,
  writeStoredMeetViewSettings,
  type MeetViewSettings,
} from "./lib/meet-view";
import {
  countActiveVideoEffects,
  DEFAULT_VIDEO_EFFECTS,
  hasActiveVideoEffects,
  normalizeVideoEffectsState,
  normalizeVideoEffectsStateForStorage,
  type BackgroundEffectId,
  type VideoEffectsState,
} from "./lib/video-effects";
import { getCustomVideoBackground } from "./lib/video-effects-custom-backgrounds";
import {
  prewarmVideoEffectsAssetsDeferred,
  prewarmVideoEffectsRuntimeDeferred,
} from "./lib/video-effects-lazy";
import {
  getBrowserNetworkInformation,
  getBrowserNetworkSnapshot,
} from "./lib/network-information";
import { resolveEffectiveCameraPublishSettings } from "./lib/media-quality-settings";
import { ServerError } from "./lib/server-error";
import {
  clearMediaDeviceError,
  generateRoomCode,
  isSystemUserId,
  sanitizeInstitutionDisplayName,
} from "./lib/utils";
import { markMeetingCreatedHere } from "./lib/new-meeting";
import type { VideoEffectsBridgeState } from "./components/VideoEffectsBridge";
import { logCallError } from "./lib/call-error-capture";
import { deriveInCallAlerts } from "./lib/in-call-alerts";
import { NETWORK_BLOCKED_MESSAGE } from "./lib/media-path-recovery";
import type { SetupNotice } from "./lib/setup-notice";
import {
  clearRejoinIntent,
  readRejoinIntent,
  saveRejoinIntent,
  type RejoinMedia,
} from "./lib/rejoin-intent";
import { resolveMeetingClientId } from "@/lib/sfu-client-id";
import { buildMeetingPath, buildWebinarPath, roomIdFromMeetingPath } from "@/lib/meeting-links";

type MeetUser = {
  id?: string;
  email?: string | null;
  name?: string | null;
};

type MeetVideoDebugWindow = Window & {
  __conclaveGetMeetVideoDebug?: () => Record<string, unknown>;
  __conclaveMeetVideoDebug?: Record<string, unknown>;
  __conclaveCloseLocalVideoProducerForDebug?: (
    reason?: string,
  ) => Promise<Record<string, unknown>>;
};

const VideoEffectsBridge = dynamic(
  () => import("./components/VideoEffectsBridge"),
  { ssr: false },
);

const VIDEO_EFFECTS_OFF_STATE: VideoEffectsBridgeState = {
  effectiveStream: null,
  processedTrackVersion: 0,
  processedTrackReady: false,
  status: "off",
  error: null,
  debugStats: null,
};

const MEDIA_BLOCKED_ALERT: MeetError = {
  code: "NETWORK_BLOCKED",
  message: NETWORK_BLOCKED_MESSAGE,
  recoverable: true,
};
const GUEST_USER_STORAGE_KEY = "conclave:guest-user";
const DEBUG_VIDEO_EFFECTS_STORAGE_KEY = "conclave:debug-video-effects";
const VIDEO_EFFECTS_STORAGE_KEY = "conclave:video-effects";

const isMeetVideoDebugEnabled = () => {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(DEBUG_VIDEO_EFFECTS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
};

const readStoredVideoEffects = (): VideoEffectsState => {
  if (typeof window === "undefined") return DEFAULT_VIDEO_EFFECTS;
  try {
    const storedValue = window.localStorage.getItem(VIDEO_EFFECTS_STORAGE_KEY);
    if (!storedValue) return DEFAULT_VIDEO_EFFECTS;
    return normalizeVideoEffectsState(JSON.parse(storedValue));
  } catch {
    return DEFAULT_VIDEO_EFFECTS;
  }
};

const writeStoredVideoEffects = (effects: VideoEffectsState) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      VIDEO_EFFECTS_STORAGE_KEY,
      JSON.stringify(normalizeVideoEffectsStateForStorage(effects)),
    );
  } catch {}
};

const areVideoEffectsEqual = (
  left: VideoEffectsState,
  right: VideoEffectsState,
) => JSON.stringify(left) === JSON.stringify(right);

const getMeetVideoEffectsDebugSnapshot = (effects: VideoEffectsState) => {
  const normalized = normalizeVideoEffectsState(effects);
  const dataUrlBytes = normalized.customBackgroundDataUrl?.length ?? 0;

  return {
    ...normalized,
    customBackgroundDataUrl: dataUrlBytes > 0 ? "[redacted]" : null,
    customBackgroundDataUrlBytes: dataUrlBytes,
  };
};

const hasLiveVideoTrack = (stream: MediaStream | null | undefined) =>
  Boolean(stream?.getVideoTracks().some((track) => track.readyState === "live"));

const getMeetTrackDebugSnapshot = (track: MediaStreamTrack | null) => {
  if (!track) return null;
  let settings: MediaTrackSettings = {};
  try {
    settings = track.getSettings();
  } catch {
    settings = {};
  }
  return {
    id: track.id,
    kind: track.kind,
    label: track.label,
    enabled: track.enabled,
    muted: track.muted,
    readyState: track.readyState,
    settings,
  };
};

const getDebugTrackId = (track: unknown) => {
  if (typeof track !== "object" || track === null) return null;
  const id = (track as { id?: unknown }).id;
  return typeof id === "string" ? id : null;
};

const getVideoEffectsDebugTrackId = (
  debugStats: Record<string, unknown> | null | undefined,
  key: "outputTrack" | "sourceTrack",
) => getDebugTrackId(debugStats?.[key]);

const getVideoEffectsChainedSourceTrackId = (
  debugStats: Record<string, unknown> | null | undefined,
  rawTrackId: string | null,
) => {
  if (!rawTrackId) return null;
  const sourceTrackId = getVideoEffectsDebugTrackId(debugStats, "sourceTrack");
  if (!sourceTrackId) return null;
  const meetVideoPipe = debugStats?.meetVideoPipe;
  if (typeof meetVideoPipe !== "object" || meetVideoPipe === null) {
    return null;
  }
  const gate = (meetVideoPipe as { gate?: unknown }).gate;
  if (typeof gate !== "object" || gate === null) return null;
  const gateRecord = gate as {
    active?: unknown;
    rawTrack?: unknown;
  };
  const gateRawTrackId = getDebugTrackId(gateRecord.rawTrack);
  if (gateRecord.active === true && gateRawTrackId === rawTrackId) {
    return sourceTrackId;
  }
  return null;
};

const getVideoEffectsDebugOutputPublished = (
  debugStats: Record<string, unknown> | null | undefined,
) => {
  if (debugStats?.outputTrackPublished === true) return true;
  const framePipeline = debugStats?.framePipeline;
  if (typeof framePipeline !== "object" || framePipeline === null) {
    return false;
  }
  return (
    (framePipeline as { outputTrackPublished?: unknown })
      .outputTrackPublished === true
  );
};

const getMeetStreamDebugSnapshot = (stream: MediaStream | null) => {
  if (!stream) return null;
  return {
    id: stream.id,
    active: stream.active,
    audioTracks: stream.getAudioTracks().map(getMeetTrackDebugSnapshot),
    videoTracks: stream.getVideoTracks().map(getMeetTrackDebugSnapshot),
  };
};

const serializeMeetVideoDebugPayload = (payload: unknown) => {
  if (typeof payload === "string") return payload;
  try {
    return JSON.stringify(payload);
  } catch {
    return String(payload);
  }
};


const logMeetVideo = (event: string, payload?: unknown) => {
  if (!isMeetVideoDebugEnabled()) return;
  if (payload === undefined) {
    console.debug(`[Meets video] ${event}`);
    return;
  }
  console.debug(`[Meets video] ${event}`, serializeMeetVideoDebugPayload(payload));
};

const warnMeetVideo = (event: string, payload?: unknown) => {
  if (!isMeetVideoDebugEnabled()) return;
  if (payload === undefined) {
    console.warn(`[Meets video] ${event}`);
    return;
  }
  console.warn(`[Meets video] ${event}`, serializeMeetVideoDebugPayload(payload));
};

const isGuestUser = (
  candidate?: MeetUser | null,
): candidate is MeetUser & { id: string } =>
  Boolean(candidate?.id?.startsWith("guest-"));

const isGeneratedGuestDisplayName = (value?: string | null): boolean =>
  Boolean(value?.trim().match(/^Guest\s+\d/i));

const parseGuestUser = (raw: string | null): MeetUser | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : undefined;
    if (!id || !id.startsWith("guest-")) {
      return null;
    }
    const email =
      typeof record.email === "string"
        ? record.email
        : record.email === null
          ? null
          : undefined;
    const name =
      typeof record.name === "string"
        ? record.name
        : record.name === null
          ? null
          : undefined;
    if (isGeneratedGuestDisplayName(name)) {
      return null;
    }
    return { id, email, name };
  } catch {
    return null;
  }
};

const normalizeSessionUser = (user: {
  id?: string;
  email?: string | null;
  name?: string | null;
}): MeetUser | undefined => {
  if (!user.id) return undefined;
  const email = user.email || null;
  return {
    id: user.id,
    email,
    name: sanitizeInstitutionDisplayName(
      user.name || UNNAMED_PARTICIPANT,
      email,
    ),
  };
};

export type MeetsClientProps = {
  initialRoomId?: string;
  clientId?: string;
  enableRoomRouting?: boolean;
  forceJoinOnly?: boolean;
  bypassMediaPermissions?: boolean;
  user?: {
    id?: string;
    email?: string | null;
    name?: string | null;
  };
  isAdmin?: boolean;
  getJoinInfo: AskForJoinInfo;
  joinMode?: JoinMode;
  autoJoinOnMount?: boolean;
  hideJoinUI?: boolean;
  webinarTitle?: string;
  getRooms?: () => Promise<RoomInfo[]>;
  getRoom?: (roomId: string) => Promise<RoomInfo | null>;
  reactionAssets?: string[];
};

export default function MeetsClient({
  initialRoomId,
  clientId,
  enableRoomRouting = false,
  forceJoinOnly = false,
  bypassMediaPermissions = false,
  user,
  isAdmin = false,
  getJoinInfo,
  joinMode = "meeting",
  autoJoinOnMount = false,
  hideJoinUI = false,
  webinarTitle,
  getRooms,
  getRoom,
  reactionAssets,
}: MeetsClientProps) {
  const { data: authSession, isPending: isAuthSessionPending } = useSession();
  const authSessionUser = authSession?.user;
  const [currentUser, setCurrentUser] = useState<MeetUser | undefined>(user);
  const [currentIsAdmin, setCurrentIsAdmin] = useState(isAdmin);
  const [pendingNewMeetingRoomId, setPendingNewMeetingRoomId] =
    useState<string | null>(null);
  const [setupNotice, setSetupNotice] = useState<SetupNotice | null>(null);
  const [callOutcome, setCallOutcome] = useState<CallOutcome | null>(null);
  const [rejoinMedia, setRejoinMedia] = useState(() =>
    typeof window === "undefined"
      ? null
      : readRejoinIntent({
          roomId: initialRoomId ?? "",
          clientId: resolveMeetingClientId(clientId),
        }),
  );
  useEffect(() => {
    if (rejoinMedia) clearRejoinIntent();
  }, [rejoinMedia]);
  const [guestStorageReady, setGuestStorageReady] = useState(false);
  const [appsSocket, setAppsSocket] = useState<Socket | null>(null);
  const [viewSettings, setViewSettings] = useState<MeetViewSettings>(
    readStoredMeetViewSettings,
  );
  const [browserSaveDataMode, setBrowserSaveDataMode] = useState(
    () => getBrowserNetworkSnapshot().saveData === true,
  );
  const effectiveDataSaverMode =
    viewSettings.dataSaverMode || browserSaveDataMode;
  useEffect(() => {
    writeStoredMeetViewSettings(viewSettings);
  }, [viewSettings]);

  useEffect(() => {
    const syncBrowserSaveDataMode = () => {
      setBrowserSaveDataMode(getBrowserNetworkSnapshot().saveData === true);
    };
    const connection = getBrowserNetworkInformation();

    syncBrowserSaveDataMode();
    connection?.addEventListener?.("change", syncBrowserSaveDataMode);
    return () => {
      connection?.removeEventListener?.("change", syncBrowserSaveDataMode);
    };
  }, []);

  useEffect(() => {
    if (guestStorageReady || typeof window === "undefined") return;
    if (isAuthSessionPending) return;
    if (!user && !authSessionUser?.id) {
      const storedGuestRaw = window.localStorage.getItem(GUEST_USER_STORAGE_KEY);
      const storedGuest = parseGuestUser(storedGuestRaw);
      if (storedGuest) {
        setCurrentUser(storedGuest);
      } else if (storedGuestRaw) {
        window.localStorage.removeItem(GUEST_USER_STORAGE_KEY);
      }
    }
    setGuestStorageReady(true);
  }, [authSessionUser?.id, guestStorageReady, isAuthSessionPending, user]);

  useEffect(() => {
    if (!guestStorageReady || typeof window === "undefined") return;
    if (isGuestUser(currentUser)) {
      window.localStorage.setItem(
        GUEST_USER_STORAGE_KEY,
        JSON.stringify(currentUser),
      );
      return;
    }
    window.localStorage.removeItem(GUEST_USER_STORAGE_KEY);
  }, [currentUser, guestStorageReady]);

  const clearGuestStorage = useCallback(() => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(GUEST_USER_STORAGE_KEY);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    const nextUser = normalizeSessionUser(user);
    if (!nextUser) return;
    clearGuestStorage();
    setCurrentUser((current) => {
      if (
        current?.id === nextUser.id &&
        current?.email === nextUser.email &&
        current?.name === nextUser.name
      ) {
        return current;
      }
      return nextUser;
    });
    setCurrentIsAdmin(isAdmin);
  }, [clearGuestStorage, isAdmin, user]);

  useEffect(() => {
    const nextUser = authSessionUser
      ? normalizeSessionUser(authSessionUser)
      : undefined;
    if (!nextUser) return;
    clearGuestStorage();
    setCurrentUser((current) => {
      if (
        current?.id === nextUser.id &&
        current?.email === nextUser.email &&
        current?.name === nextUser.name
      ) {
        return current;
      }
      return nextUser;
    });
    setCurrentIsAdmin(isAdmin);
  }, [
    authSessionUser?.email,
    authSessionUser?.id,
    authSessionUser?.name,
    clearGuestStorage,
    isAdmin,
  ]);

  const prewarm = usePrewarmSocket();

  const refs = useMeetRefs();
  const earlyConnections = useEarlyConnections(getJoinInfo, refs.sessionIdRef);
  const connectionQualityDebugRef = useRef<ConnectionQualityStats | null>(null);
  const networkManagedVideoQualityRef = useRef(false);
  const adaptivePublishDebugRef =
    useRef<AdaptivePublishQualityDebugSnapshot | null>(null);
  const adaptiveConsumerDebugRef =
    useRef<AdaptiveConsumerPreferencesDebugSnapshot | null>(null);
  const {
    connectionState,
    setConnectionState,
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
    waitingMessage,
    isPublishingJoinMedia,
    setIsPublishingJoinMedia,
    setWaitingMessage,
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
    isBrowserAudioMuted,
    setIsBrowserAudioMuted,
    meetVolume,
    setMeetVolume,
    hostUserId,
    setHostUserId,
    hostUserIds,
    setHostUserIds,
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
    setWebinarSpeakerUserId,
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
    serverRestartNotice,
    setServerRestartNotice,
    adminNotice,
    setAdminNotice,
  } = useMeetState({ initialRoomId, deviceIntents: refs.deviceIntents });
  if (rejoinMedia && connectionState === "joined") setRejoinMedia(null);
  const consumeRejoinMedia = useCallback(() => setRejoinMedia(null), []);

  const [serverActiveSpeakerAvailable, setServerActiveSpeakerAvailable] =
    useState(false);
  const handleVideoAdaptivePauseStateChange = useCallback(
    (change: AdaptiveConsumerVideoPauseStateChange) => {
      dispatchParticipants({
        type: "UPDATE_VIDEO_ADAPTIVE_PAUSED",
        userId: change.userId,
        producerId: change.producerId,
        adaptivelyPaused: change.adaptivelyPaused,
      });
    },
    [dispatchParticipants],
  );
  const [videoEffects, setVideoEffects] =
    useState<VideoEffectsState>(readStoredVideoEffects);
  const [framingRecenterToken, setFramingRecenterToken] = useState(0);
  const [devCameraStream, setDevCameraStream] = useState<MediaStream | null>(
    null,
  );
  const [isDocumentVisible, setIsDocumentVisible] = useState(
    () =>
      typeof document === "undefined" ||
      document.visibilityState === "visible",
  );
  const activeVideoEffectsCount = useMemo(
    () => countActiveVideoEffects(videoEffects),
    [videoEffects],
  );
  const shouldDeferVideoEffectsPreload =
    useBandwidthHeavyPreloadDeferred();
  const shouldRunVisualVideoEffects = activeVideoEffectsCount > 0;
  const [videoEffectsBridgeState, setVideoEffectsBridgeState] =
    useState<VideoEffectsBridgeState>(VIDEO_EFFECTS_OFF_STATE);
  const handleVideoEffectsBridgeStateChange = useCallback(
    (state: VideoEffectsBridgeState) => {
      setVideoEffectsBridgeState(state);
    },
    [],
  );
  const getVideoPublishTrackRef = useRef<
    ((stream?: MediaStream | null) => MediaStreamTrack | null) | null
  >(null);
  const suppressedProcessedPublishTrackRef = useRef<{
    trackId: string;
    processedTrackVersion: number;
    reason: string;
  } | null>(null);
  const publishTrackSwitchRef = useRef<{
    sequence: number;
    promise: Promise<void>;
  }>({
    sequence: 0,
    promise: Promise.resolve(),
  });
  const restoredVideoEffectsPrewarmDoneRef = useRef(false);
  const cameraLiveEffectsPrewarmDoneRef = useRef(false);

  useEffect(() => {
    const syncDocumentVisibility = () => {
      setIsDocumentVisible(document.visibilityState === "visible");
    };
    syncDocumentVisibility();
    document.addEventListener("visibilitychange", syncDocumentVisibility);
    window.addEventListener("pageshow", syncDocumentVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncDocumentVisibility);
      window.removeEventListener("pageshow", syncDocumentVisibility);
    };
  }, []);

  useEffect(() => {
    const normalized = normalizeVideoEffectsState(videoEffects);
    if (areVideoEffectsEqual(videoEffects, normalized)) return;
    setVideoEffects(normalized);
  }, [videoEffects]);

  useEffect(() => {
    let cancelled = false;
    let timeoutId: number | null = null;
    let idleId: number | null = null;
    const run = () => {
      if (cancelled) return;
      if (activeVideoEffectsCount <= 0) return;
      if (!isDocumentVisible) return;
      if (shouldDeferVideoEffectsPreload) return;
      void prewarmVideoEffectsRuntimeDeferred({
        reason: "meet-shell-runtime",
        outputWriter: true,
      });
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (
        callback: IdleRequestCallback,
        options?: IdleRequestOptions,
      ) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (typeof idleWindow.requestIdleCallback === "function") {
      idleId = idleWindow.requestIdleCallback(run, { timeout: 1800 });
    } else {
      timeoutId = window.setTimeout(run, 300);
    }
    return () => {
      cancelled = true;
      if (
        idleId !== null &&
        typeof idleWindow.cancelIdleCallback === "function"
      ) {
        idleWindow.cancelIdleCallback(idleId);
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    activeVideoEffectsCount,
    isDocumentVisible,
    shouldDeferVideoEffectsPreload,
  ]);

  useEffect(() => {
    writeStoredVideoEffects(videoEffects);
  }, [videoEffects]);

  useEffect(() => {
    if (
      videoEffects.background !== "custom" ||
      !videoEffects.customBackgroundId ||
      videoEffects.customBackgroundDataUrl
    ) {
      return;
    }

    let cancelled = false;
    const customBackgroundId = videoEffects.customBackgroundId;
    void getCustomVideoBackground(customBackgroundId)
      .then((background) => {
        if (cancelled) return;
        setVideoEffects((current) => {
          if (
            current.background !== "custom" ||
            current.customBackgroundId !== customBackgroundId ||
            current.customBackgroundDataUrl
          ) {
            return current;
          }
          if (!background) {
            return {
              ...current,
              background: DEFAULT_VIDEO_EFFECTS.background,
              customBackgroundId: DEFAULT_VIDEO_EFFECTS.customBackgroundId,
              customBackgroundDataUrl:
                DEFAULT_VIDEO_EFFECTS.customBackgroundDataUrl,
              customBackgroundName: DEFAULT_VIDEO_EFFECTS.customBackgroundName,
            };
          }
          return {
            ...current,
            customBackgroundDataUrl: background.dataUrl,
            customBackgroundName: background.name,
          };
        });
      })
      .catch(() => {
        if (cancelled) return;
        setVideoEffects((current) =>
          current.background === "custom" &&
          current.customBackgroundId === customBackgroundId &&
          !current.customBackgroundDataUrl
            ? {
                ...current,
                background: DEFAULT_VIDEO_EFFECTS.background,
                customBackgroundId: DEFAULT_VIDEO_EFFECTS.customBackgroundId,
                customBackgroundDataUrl:
                  DEFAULT_VIDEO_EFFECTS.customBackgroundDataUrl,
                customBackgroundName: DEFAULT_VIDEO_EFFECTS.customBackgroundName,
              }
            : current,
        );
      });

    return () => {
      cancelled = true;
    };
  }, [
    videoEffects.background,
    videoEffects.customBackgroundDataUrl,
    videoEffects.customBackgroundId,
  ]);

  useEffect(() => {
    if (!hasActiveVideoEffects(videoEffects)) {
      restoredVideoEffectsPrewarmDoneRef.current = false;
      return;
    }
    if (restoredVideoEffectsPrewarmDoneRef.current) return;
    if (!isDocumentVisible) return;
    if (shouldDeferVideoEffectsPreload) return;
    restoredVideoEffectsPrewarmDoneRef.current = true;
    const backgroundNeedsSegmentation =
      videoEffects.background !== "none" &&
      (videoEffects.background !== "custom" ||
        Boolean(videoEffects.customBackgroundDataUrl));
    const backgrounds: BackgroundEffectId[] =
      backgroundNeedsSegmentation &&
      videoEffects.background !== "blur-light" &&
      videoEffects.background !== "blur-strong" &&
      videoEffects.background !== "custom"
        ? [videoEffects.background]
        : [];
    void prewarmVideoEffectsAssetsDeferred({
      segmentation: backgroundNeedsSegmentation,
      face: videoEffects.filter !== "none" || videoEffects.framing,
      faceFilter:
        videoEffects.filter !== "none" ? videoEffects.filter : undefined,
      backgrounds,
      reason: "restored-effects-state",
    });
  }, [isDocumentVisible, shouldDeferVideoEffectsPreload, videoEffects]);

  useEffect(() => {
    if (cameraLiveEffectsPrewarmDoneRef.current) return;
    if (activeVideoEffectsCount <= 0) return;
    if (isCameraOff || !hasLiveVideoTrack(localStream)) return;
    if (!isDocumentVisible) return;
    if (shouldDeferVideoEffectsPreload) return;

    cameraLiveEffectsPrewarmDoneRef.current = true;
    void prewarmVideoEffectsAssetsDeferred({
      segmentation: true,
      face: true,
      reason: "camera-live",
    });
  }, [
    activeVideoEffectsCount,
    isDocumentVisible,
    isCameraOff,
    localStream,
    shouldDeferVideoEffectsPreload,
  ]);

  const [browserAudioNeedsGesture, setBrowserAudioNeedsGesture] =
    useState(false);
  const [browserAudioPlaybackAttempt, setBrowserAudioPlaybackAttempt] =
    useState(0);
  const [isVoiceAgentDialogOpen, setIsVoiceAgentDialogOpen] = useState(false);
  const toggleMuteCommandRef = useRef<(() => void | Promise<void>) | null>(null);
  const toggleCameraCommandRef = useRef<(() => void | Promise<void>) | null>(
    null,
  );
  const ensureProducerTransportRef = useRef<
    ((options?: ProducerTransportEnsureOptions) => Promise<boolean>) | null
  >(null);
  const republishScreenShareRef = useRef<
    ((
      reason: string,
      options?: ScreenShareRepublishOptions,
    ) => Promise<boolean>) | null
  >(null);
  const setHandRaisedCommandRef = useRef<((raised: boolean) => void) | null>(
    null,
  );
  const leaveRoomCommandRef = useRef<(() => void) | null>(null);

  const handleToggleMuteCommand = useCallback(() => {
    void toggleMuteCommandRef.current?.();
  }, []);

  useHotkey(
    HOTKEYS.toggleMute.keys,
    handleToggleMuteCommand,
    {
      enabled: connectionState === "joined",
      requireReset: true,
      ignoreInputs: true,
    },
  );

  const handleToggleCameraCommand = useCallback(() => {
    void toggleCameraCommandRef.current?.();
  }, []);

  const handleSetHandRaisedCommand = useCallback((raised: boolean) => {
    setHandRaisedCommandRef.current?.(raised);
  }, []);

  const handleLeaveCommand = useCallback(() => {
    leaveRoomCommandRef.current?.();
  }, []);

  useEffect(() => {
    if (!enableRoomRouting && !forceJoinOnly) return;
    if (roomId.trim().length > 0) return;
    if (typeof window === "undefined") return;
    const path = window.location.pathname.replace(/^\/+/, "");
    if (!path) return;
    const pathRoomId = roomIdFromMeetingPath(decodeURIComponent(path));
    if (!pathRoomId) return;
    setRoomId(pathRoomId);
  }, [enableRoomRouting, forceJoinOnly, roomId, setRoomId]);

  useEffect(() => {
    if (!autoJoinOnMount) return;
    if (!roomId || roomId.trim().length === 0) return;
    refs.shouldAutoJoinRef.current = true;
  }, [autoJoinOnMount, roomId, refs.shouldAutoJoinRef]);

  const {
    setNetworkManagedVideoQuality,
    mediaQualitySettings,
    mediaQualitySettingsRef,
    setMediaQualitySettings,
    isMirrorCamera,
    setIsMirrorCamera,
    selectedAudioInputDeviceId,
    setSelectedAudioInputDeviceId,
    selectedAudioOutputDeviceId,
    setSelectedAudioOutputDeviceId,
    selectedVideoInputDeviceId,
    setSelectedVideoInputDeviceId,
    isNoiseCancellationEnabled,
    setIsNoiseCancellationEnabled,
  } = useMeetMediaSettings({
    videoQualityRef: refs.videoQualityRef,
    networkManagedVideoQualityRef,
    allowNetworkAutoDowngrade:
      connectionState === "disconnected" || connectionState === "waiting",
    initialAudioInputDeviceId: rejoinMedia?.microphoneId,
    initialVideoInputDeviceId: rejoinMedia?.cameraId,
  });

  const cameraPublishSettings = useMemo(
    () =>
      resolveEffectiveCameraPublishSettings(
        mediaQualitySettings.camera,
        activeVideoEffectsCount > 0,
      ),
    [activeVideoEffectsCount, mediaQualitySettings.camera],
  );

  const cameraPreview = useLocalCameraPreview({
    deviceId: selectedVideoInputDeviceId,
    publishSettings: cameraPublishSettings,
  });
  const stopCameraPreview = cameraPreview.stop;
  const localStreamHasLiveVideo = hasLiveVideoTrack(localStream);
  useEffect(() => {
    if (localStreamHasLiveVideo) stopCameraPreview();
  }, [localStreamHasLiveVideo, stopCameraPreview]);

  const isAdminFlag = Boolean(currentIsAdmin);
  const isWebinarAttendee =
    joinMode === "webinar_attendee" || webinarRole === "attendee";
  const isReadOnlyObserver = isWebinarAttendee;
  const canModerateMeeting = isAdminFlag && !isReadOnlyObserver;
  const shouldRunVideoEffects = shouldRunVisualVideoEffects && !callOutcome;
  const shouldPublishProcessedVideo = shouldRunVisualVideoEffects;
  const normalizedCurrentUserName =
    typeof currentUser?.name === "string"
      ? sanitizeInstitutionDisplayName(currentUser.name, currentUser.email)
      : currentUser?.name;

  const sessionId = refs.sessionIdRef.current;
  const userEmail = normalizedCurrentUserName || "You";
  const [issuedUserKey, setIssuedUserKey] = useState<string | null>(null);
  const [roomToJoinAsIssued, setRoomToJoinAsIssued] = useState<string | null>(
    null,
  );
  const userKey = issuedUserKey ?? `guest-${sessionId}`;
  const userId = `${userKey}#${sessionId}`;
  const adoptJoinIdentity = useCallback(
    (token: string, targetRoomId: string): boolean => {
      const issuedKey = readJoinTokenUserKey(token);
      if (!issuedKey || issuedKey === userKey) return false;
      setIssuedUserKey(issuedKey);
      setRoomToJoinAsIssued(targetRoomId);
      return true;
    },
    [userKey],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const updateOfflineState = () => {
      setIsNetworkOffline(!window.navigator.onLine);
    };

    updateOfflineState();
    window.addEventListener("offline", updateOfflineState);
    window.addEventListener("online", updateOfflineState);

    return () => {
      window.removeEventListener("offline", updateOfflineState);
      window.removeEventListener("online", updateOfflineState);
    };
  }, [setIsNetworkOffline]);

  const {
    setDisplayNames,
    displayNameInput,
    setDisplayNameInput,
    resolveDisplayName,
  } = useMeetDisplayName({
    user: currentUser,
    userId,
    isAdmin: isAdminFlag,
    socketRef: refs.socketRef,
    joinOptionsRef: refs.joinOptionsRef,
  });
  const appsUser = useMemo(
    () => ({
      id: userId,
      name:
        publicName(displayNameInput) ||
        normalizedCurrentUserName ||
        UNNAMED_PARTICIPANT,
    }),
    [userId, displayNameInput, normalizedCurrentUserName],
  );

  const { availableRooms, refreshRooms } = useMeetRooms({
    isAdmin: isAdminFlag,
    getRooms,
    getRoom,
  });

  const {
    reactionStore,
    reactionOptions,
    addReaction,
    sendReaction,
    clearReactions,
  } = useMeetReactions({
    userId,
    socketRef: refs.socketRef,
    isObserverMode: isWebinarAttendee,
    reactionAssets,
  });

  const isInMeeting = connectionState !== "disconnected";
  const roomAiRef = useRef<RoomAiController | null>(null);
  const getRoomAi = useCallback(() => roomAiRef.current, []);
  const loadRoomAi = useCallback(async () => roomAiRef.current?.whenReady() ?? null, []);
  const {
    request: aiConsentRequest,
    answer: answerAiConsent,
    askAiUse,
    confirmAiUse,
    agreedCompanies,
    agreeAfterRefusal,
  } = useAiConsent(isInMeeting, loadRoomAi);
  const { gameAiConsent, gameAnswers } = useGameAiConsent({ agreedCompanies, agreeAfterRefusal });
  const {
    ttsSpeakerId,
    activeTtsMessageId,
    handleTtsMessage,
    replayTts,
    stopTts,
    availableSystemVoices,
    selectedSystemVoiceUri,
    setSelectedSystemVoiceUri,
    clonedVoice,
    saveClonedVoice,
    clearClonedVoice,
  } = useMeetTts({
    getRoomAi,
    meetVolume,
    audioOutputDeviceId: selectedAudioOutputDeviceId,
  });
  const { allowOwnVoice, getOutgoingVoiceToken } = useOwnVoice({
    voice: clonedVoice,
    saveVoice: saveClonedVoice,
    askAiUse,
    agreedCompanies,
  });
  const effectiveActiveSpeakerId = ttsSpeakerId ?? activeSpeakerId;

  const handleReplayTtsMessage = useCallback(
    (message: ChatMessage) => {
      replayTts({
        userId: message.userId,
        displayName: message.displayName,
        text: getTtsMessageText(message.content),
        ttsVoiceToken: message.ttsVoiceToken,
        messageId: message.id,
      });
    },
    [replayTts],
  );

  const hiddenSenders = useHiddenSenders(roomId);

  const assistantContextRef = useRef<ConclaveAssistantContext>({
    transcript: "",
    transcriptActive: false,
  });
  const getAssistantContextRef = useRef(() => assistantContextRef.current);
  const getPeopleInCall = useCallback(
    () =>
      Array.from(participants.values()).flatMap((participant) =>
        participant.stayId &&
        participant.userId !== userId &&
        !participant.isLeaving &&
        !isSystemUserId(participant.userId)
          ? {
              userId: participant.userId,
              stayId: participant.stayId,
              name: resolveDisplayName(participant.userId),
              isHost:
                participant.userId === hostUserId ||
                hostUserIds.includes(participant.userId),
            }
          : [],
      ),
    [hostUserId, hostUserIds, participants, resolveDisplayName, userId],
  );

  const {
    chatMessages,
    setChatMessages,
    chatOverlayMessages,
    setChatOverlayMessages,
    isChatOpen,
    unreadCount,
    setUnreadCount,
    chatInput,
    setChatInput,
    toggleChat,
    sendChat,
    askAssistant,
    sendChatGif,
    sendChatImage,
    isChatOpenRef,
    replyTarget,
    startReply,
    cancelReply,
    toggleMessageReaction,
    assistantApiKeyPrompt,
    submitAssistantApiKey,
    cancelAssistantApiKeyPrompt,
    resolveAssistantToolApproval,
  } = useMeetChat({
    socketRef: refs.socketRef,
    roomId,
    isInMeeting,
    currentUserId: userId,
    currentUserDisplayName:
      displayNameInput ||
      normalizedCurrentUserName ||
      "You",
    isObserverMode: isWebinarAttendee,
    isChatLocked,
    isAdmin: isAdminFlag,
    isDmEnabled,
    areImageAttachmentsEnabled,
    isMuted,
    isCameraOff,
    onToggleMute: handleToggleMuteCommand,
    onToggleCamera: handleToggleCameraCommand,
    onSetHandRaised: handleSetHandRaisedCommand,
    onLeaveRoom: handleLeaveCommand,
    onTtsMessage: handleTtsMessage,
    getOutgoingVoiceToken,
    isTtsDisabled,
    getAssistantContext: getAssistantContextRef.current,
    confirmAiUse,
    agreedCompanies,
    agreeAfterRefusal,
    getPeopleInCall,
  });

  const shownChatMessages = useMemo(
    () => messagesFromShownSenders(hiddenSenders.hiddenSenders, chatMessages),
    [chatMessages, hiddenSenders.hiddenSenders],
  );
  const shownChatOverlayMessages = useMemo(
    () =>
      messagesFromShownSenders(hiddenSenders.hiddenSenders, chatOverlayMessages),
    [chatOverlayMessages, hiddenSenders.hiddenSenders],
  );
  const submitMeetingReport = useCallback(
    (request: ReportRequest) => submitReport(refs.socketRef.current, request),
    [refs.socketRef],
  );

  const handlePreferredVideoPublishTrackRejected = useCallback(
    (track: MediaStreamTrack, reason: string) => {
      const processedTrack = refs.processedVideoTrackRef.current;
      if (!processedTrack || processedTrack.id !== track.id) return;

      suppressedProcessedPublishTrackRef.current = {
        trackId: track.id,
        processedTrackVersion: videoEffectsBridgeState.processedTrackVersion,
        reason,
      };
      warnMeetVideo("suppress_processed_publish_track_after_raw_repair", {
        reason,
        processedTrack: getMeetTrackDebugSnapshot(processedTrack),
        processedTrackVersion: videoEffectsBridgeState.processedTrackVersion,
      });
    },
    [
      refs.processedVideoTrackRef,
      videoEffectsBridgeState.processedTrackVersion,
    ],
  );

  const isParticipantMicrophoneActivationBlocked =
    !isAdminFlag && !isParticipantUnmuteAllowed;
  const isParticipantCameraActivationBlocked =
    !isAdminFlag && !isParticipantVideoAllowed;

  const [isCameraHeldBack, setIsCameraHeldBack] = useState(false);
  const {
    showPermissionHint,
    screenShareControlState,
    requestMediaPermissions,
    handleAudioInputDeviceChange,
    handleVideoInputDeviceChange,
    handleAudioOutputDeviceChange,
    updateVideoQualityRef,
    runCameraTrackOperation,
    replaceWebcamProducerTopology,
    requestAudioProducerRecovery,
    requestCameraProducerRecovery,
    prepareAudioPublishTrack,
    toggleMute,
    toggleCamera,
    toggleScreenShare,
    stopLocalTrack,
    handleLocalTrackEnded,
    playNotificationSound,
    primeAudioOutput,
    refreshScreenAudioProducerForNetworkProfile,
  } = useMeetMedia({
    isObserverMode: isWebinarAttendee,
    deviceIntents: refs.deviceIntents,
    connectionState,
    isMuted,
    setIsMuted,
    isCameraOff,
    isCameraHeldBack,
    setIsCameraOff,
    cameraDisabled: viewSettings.audioOnlyMode,
    microphoneUnmuteDisabled: isParticipantMicrophoneActivationBlocked,
    cameraEnableDisabled: isParticipantCameraActivationBlocked,
    isScreenSharing,
    setIsScreenSharing,
    activeScreenShareId,
    setActiveScreenShareId,
    localStream,
    setLocalStream,
    setMeetError,
    setMediaError,
    selectedAudioInputDeviceId,
    setSelectedAudioInputDeviceId,
    setSelectedAudioOutputDeviceId,
    selectedVideoInputDeviceId,
    setSelectedVideoInputDeviceId,
    isNoiseCancellationEnabled,
    meetVolume,
    videoQualityRef: refs.videoQualityRef,
    mediaQualitySettings,
    mediaQualitySettingsRef,
    webcamCodecPolicyRef: refs.webcamCodecPolicyRef,
    dataSaverMode: effectiveDataSaverMode,
    activeVideoEffectsCount,
    shouldUsePreferredVideoPublishTrack: shouldPublishProcessedVideo,
    getVideoPublishTrackRef,
    onPreferredVideoPublishTrackRejected:
      handlePreferredVideoPublishTrackRejected,
    socketRef: refs.socketRef,
    deviceRef: refs.deviceRef,
    producerTransportRef: refs.producerTransportRef,
    ensureProducerTransportRef,
    republishScreenShareRef,
    audioProducerRef: refs.audioProducerRef,
    videoProducerRef: refs.videoProducerRef,
    screenProducerRef: refs.screenProducerRef,
    screenAudioProducerRef: refs.screenAudioProducerRef,
    screenShareStreamRef: refs.screenShareStreamRef,
    screenShareCaptureControllerRef: refs.screenShareCaptureControllerRef,
    intentionalLocalProducerCloseIdsRef:
      refs.intentionalLocalProducerCloseIdsRef,
    localStreamRef: refs.localStreamRef,
    connectionQualityRef: connectionQualityDebugRef,
    intentionalTrackStopsRef: refs.intentionalTrackStopsRef,
    permissionHintTimeoutRef: refs.permissionHintTimeoutRef,
    audioContextRef: refs.audioContextRef,
    mediaRecoveryBlockedRef: refs.reconnectInFlightRef,
    isPublishingJoinMedia,
  });

  const handleVideoInputDeviceSelect = useCallback(
    (deviceId: string) => {
      setSelectedVideoInputDeviceId(deviceId);
      void handleVideoInputDeviceChange(deviceId);
    },
    [setSelectedVideoInputDeviceId, handleVideoInputDeviceChange]
  );

  const participantCount = useMemo(() => {
    let count = 1;
    participants.forEach((participant) => {
      if (
        participant.userId !== userId &&
        !isSystemUserId(participant.userId)
      ) {
        count += 1;
      }
    });
    return count;
  }, [participants, userId]);

  const appsParticipants = useMemo(() => {
    const roster = [appsUser];
    participants.forEach((participant) => {
      if (
        participant.userId === userId ||
        isSystemUserId(participant.userId)
      ) {
        return;
      }
      roster.push({
        id: participant.userId,
        name: resolveDisplayName(participant.userId),
      });
    });
    return roster;
  }, [appsUser, participants, userId, resolveDisplayName]);

  const participantCountRef = useRef(participantCount);
  useEffect(() => {
    participantCountRef.current = participantCount;
  }, [participantCount]);

  const shouldPlayJoinLeaveSound = useCallback(
    (type: "join" | "leave") => {
      const currentCount = participantCountRef.current ?? 1;
      const projectedCount = type === "join" ? currentCount + 1 : currentCount;
      return projectedCount < 30;
    },
    []
  );

  const playNotificationSoundForEvents = useCallback(
    (type: "join" | "leave" | "waiting" | "handRaise") => {
      if ((type === "join" || type === "leave") && !shouldPlayJoinLeaveSound(type)) {
        return;
      }
      playNotificationSound(type);
    },
    [playNotificationSound, shouldPlayJoinLeaveSound]
  );

  useEffect(() => {
    toggleMuteCommandRef.current = toggleMute;
  }, [toggleMute]);

  useEffect(() => {
    toggleCameraCommandRef.current = toggleCamera;
  }, [toggleCamera]);

  const mediaRetryRef = useRef<Promise<void> | null>(null);

  const canRetryMedia = Boolean(mediaError?.device);

  const handleRetryMedia = useCallback(() => {
    const device = mediaError?.device;
    if (!device) return;
    if (mediaRetryRef.current) return;
    const { claimIdleDevice, claimIsCurrent } = deviceClaims(refs.deviceIntents);
    const claims = { microphone: claimIdleDevice("audio"), camera: claimIdleDevice("video") };
    mediaRetryRef.current = retryFailedMediaDevices({
      device,
      stillAsked: (target) => claimIsCurrent(claims[target]),
      isOn: (target) => {
        const intent = publishIntent(refs.deviceIntents.get());
        return target === "camera"
          ? isDevicePublishing({
              intendedOn: intent.isCameraOn,
              producer: refs.videoProducerRef.current,
            })
          : isDevicePublishing({
              intendedOn: intent.isMicOn,
              producer: refs.audioProducerRef.current,
            });
      },
      turnOn: async (target) => {
        const intent = publishIntent(refs.deviceIntents.get());
        const intendedOn =
          target === "camera" ? intent.isCameraOn : intent.isMicOn;
        if (intendedOn) {
          const kind = target === "camera" ? "video" : "audio";
          const stream = await requestMediaPermissions({
            audio: target === "microphone",
            video: target === "camera",
            audioRequired: target === "microphone",
            videoRequired: target === "camera",
          });
          const fresh = stream?.getTracks().filter((track) => track.kind === kind) ?? [];
          if (fresh.length === 0) return;
          const filled = new MediaStream(
            fillEmptySlots(refs.localStreamRef.current, fresh, stopLocalTrack),
          );
          refs.localStreamRef.current = filled;
          setLocalStream(filled);
          return;
        }
        await (target === "camera"
          ? toggleCameraCommandRef.current?.()
          : toggleMuteCommandRef.current?.());
      },
      markRecovered: (target) =>
        setMediaError((current) => clearMediaDeviceError(current, target)),
    }).finally(() => {
      mediaRetryRef.current = null;
    });
  }, [
    mediaError,
    refs.audioProducerRef,
    refs.deviceIntents,
    refs.localStreamRef,
    refs.videoProducerRef,
    requestMediaPermissions,
    setLocalStream,
    setMediaError,
    stopLocalTrack,
  ]);

  const handlePrejoinMediaCommit = useCallback(
    (handoff: PrejoinMediaHandoff) => {
      const liveTracks =
        handoff.stream
          ?.getTracks()
          .filter((track) => {
            if (track.readyState !== "live") return false;
            if (track.kind === "video") return handoff.isCameraOn;
            if (track.kind === "audio") return handoff.isMicOn;
            return true;
          }) ?? [];
      const liveTrackIds = new Set(liveTracks.map((track) => track.id));
      const nextStream =
        liveTracks.length > 0 ? new MediaStream(liveTracks) : null;
      const hasLiveAudio = liveTracks.some((track) => track.kind === "audio");
      const hasLiveVideo = liveTracks.some((track) => track.kind === "video");
      const previousStream = refs.localStreamRef.current ?? localStream;

      previousStream?.getTracks().forEach((track) => {
        if (liveTrackIds.has(track.id)) return;
        stopLocalTrack(track);
      });

      refs.localStreamRef.current = nextStream;
      refs.deviceIntents.dispatch({
        type: "set",
        audio: handoff.isMicOn,
        video: handoff.isCameraOn,
      });
      refs.skipMutedMicWarmupRef.current = handoff.skipMutedMicWarmup;
      setLocalStream(nextStream);
      const joinAudioOnly = handoff.isAudioOnly === true;
      setViewSettings((settings) =>
        settings.audioOnlyMode === joinAudioOnly
          ? settings
          : { ...settings, audioOnlyMode: joinAudioOnly },
      );
      setMeetError(null);
      setMediaError((current) => {
        let next = current;
        if (hasLiveAudio) next = clearMediaDeviceError(next, "microphone");
        if (hasLiveVideo) next = clearMediaDeviceError(next, "camera");
        return next;
      });
      logMeetVideo("adopt_prejoin_media", {
        handoff: {
          stream: getMeetStreamDebugSnapshot(handoff.stream),
          isCameraOn: handoff.isCameraOn,
          isMicOn: handoff.isMicOn,
        },
        nextStream: getMeetStreamDebugSnapshot(nextStream),
        previousStream: getMeetStreamDebugSnapshot(previousStream),
      });
    },
    [
      localStream,
      refs.deviceIntents,
      refs.localStreamRef,
      refs.skipMutedMicWarmupRef,
      setLocalStream,
      setMeetError,
      stopLocalTrack,
    ],
  );

  const videoEffectsSourceStream = hasLiveVideoTrack(localStream)
    ? localStream
    : (devCameraStream ?? cameraPreview.stream);
  const processedLocalStream = shouldRunVideoEffects
    ? videoEffectsBridgeState.effectiveStream
    : null;
  const processedTrackVersion = shouldRunVideoEffects
    ? videoEffectsBridgeState.processedTrackVersion
    : 0;
  const processedTrackReady =
    shouldRunVideoEffects && videoEffectsBridgeState.processedTrackReady;
  const videoEffectsStatus = shouldRunVideoEffects
    ? videoEffectsBridgeState.status
    : "off";
  const videoEffectsError = shouldRunVideoEffects
    ? videoEffectsBridgeState.error
    : null;
  const videoEffectsDebugStats = shouldRunVideoEffects
    ? videoEffectsBridgeState.debugStats
    : null;
  const processedSourceIsLocalPreview =
    !hasLiveVideoTrack(localStream) &&
    !devCameraStream &&
    Boolean(cameraPreview.stream);
  const requireExplicitProcessedSourceMatchRef = useRef(false);
  useEffect(() => {
    if (processedSourceIsLocalPreview) {
      requireExplicitProcessedSourceMatchRef.current = true;
    }
  }, [processedSourceIsLocalPreview]);
  const displayLocalStream =
    (processedSourceIsLocalPreview ? null : processedLocalStream) ??
    localStream;
  const cameraPreviewDisplayStream = cameraPreview.stream
    ? ((processedSourceIsLocalPreview ? processedLocalStream : null) ??
      cameraPreview.stream)
    : null;
  const mirrorLocalPreview = isMirrorCamera;
  const getVideoPublishTrack = useCallback(
    (stream?: MediaStream | null) => {
      const rawTrack =
        stream?.getVideoTracks().find((track) => track.readyState === "live") ??
        refs.localStreamRef.current
          ?.getVideoTracks()
          .find((track) => track.readyState === "live") ??
        null;
      const producerTrack = refs.videoProducerRef.current?.track ?? null;
      const processedTrack = refs.processedVideoTrackRef.current;
      const suppressedProcessedPublishTrack =
        suppressedProcessedPublishTrackRef.current;
      const processedTrackSuppressed = Boolean(
        suppressedProcessedPublishTrack &&
          processedTrack &&
          suppressedProcessedPublishTrack.trackId === processedTrack.id &&
          suppressedProcessedPublishTrack.processedTrackVersion ===
            processedTrackVersion,
      );
      if (
        suppressedProcessedPublishTrack &&
        (!processedTrack ||
          suppressedProcessedPublishTrack.trackId !== processedTrack.id ||
          suppressedProcessedPublishTrack.processedTrackVersion !==
            processedTrackVersion)
      ) {
        suppressedProcessedPublishTrackRef.current = null;
      }
      const processedSourceTrackId = getVideoEffectsDebugTrackId(
        videoEffectsDebugStats,
        "sourceTrack",
      );
      const processedOutputTrackId = getVideoEffectsDebugTrackId(
        videoEffectsDebugStats,
        "outputTrack",
      );
      const processedDebugOutputPublished =
        getVideoEffectsDebugOutputPublished(videoEffectsDebugStats);
      const processedChainedSourceTrackId = getVideoEffectsChainedSourceTrackId(
        videoEffectsDebugStats,
        rawTrack?.id ?? null,
      );
      const processedSourceMatchesRawTrack = Boolean(
        processedSourceTrackId &&
          rawTrack &&
          processedSourceTrackId === rawTrack.id,
      );
      const processedSourceMatchesChainedInput = Boolean(
        processedSourceTrackId &&
          processedChainedSourceTrackId &&
          processedSourceTrackId === processedChainedSourceTrackId,
      );
      const processedTrackHasExplicitSourceMismatch = Boolean(
        processedSourceTrackId &&
          rawTrack &&
          !processedSourceMatchesRawTrack &&
          !processedSourceMatchesChainedInput,
      );
      const processedTrackHasExplicitOutputMismatch = Boolean(
        processedOutputTrackId &&
          processedTrack &&
          processedOutputTrackId !== processedTrack.id,
      );
      const processedTrackAlreadyPublished = Boolean(
        producerTrack &&
          processedTrack &&
          producerTrack.id === processedTrack.id &&
          processedTrack.readyState === "live",
      );
      const processedTrackOutputIsWarming = Boolean(
        processedTrackHasExplicitOutputMismatch &&
          !processedDebugOutputPublished &&
          processedTrackAlreadyPublished,
      );
      const processedTrackMatchesCurrentSource = Boolean(
        rawTrack &&
          !processedTrackHasExplicitSourceMismatch &&
          (!processedTrackHasExplicitOutputMismatch ||
            processedTrackOutputIsWarming),
      );
      const processedSourceExplicitlyMatches =
        processedSourceMatchesRawTrack || processedSourceMatchesChainedInput;
      if (
        requireExplicitProcessedSourceMatchRef.current &&
        !processedSourceIsLocalPreview &&
        processedSourceExplicitlyMatches
      ) {
        requireExplicitProcessedSourceMatchRef.current = false;
      }
      const processedTrackPublishBlocked = Boolean(
        processedTrack &&
          (processedSourceIsLocalPreview ||
            (requireExplicitProcessedSourceMatchRef.current &&
              !processedSourceExplicitlyMatches)),
      );
      if (processedTrackPublishBlocked && processedTrack) {
        logMeetVideo("skip_processed_track_local_preview_source", {
          processedTrack: getMeetTrackDebugSnapshot(processedTrack),
          rawTrack: getMeetTrackDebugSnapshot(rawTrack),
          processedSourceIsLocalPreview,
          processedSourceExplicitlyMatches,
        });
      } else if (
        shouldPublishProcessedVideo &&
        !processedTrackSuppressed &&
        processedTrackReady &&
        processedTrack &&
        processedTrack.readyState === "live" &&
        processedTrackMatchesCurrentSource
      ) {
        const metadataPending = !processedSourceTrackId || !processedOutputTrackId;
        logMeetVideo(
          metadataPending
            ? "select_publish_track_processed_metadata_pending"
            : "select_publish_track_processed",
          {
            processedTrack: getMeetTrackDebugSnapshot(processedTrack),
            rawStream: getMeetStreamDebugSnapshot(stream ?? null),
            rawTrack: getMeetTrackDebugSnapshot(rawTrack),
            processedSourceTrackId,
            processedOutputTrackId,
            processedDebugOutputPublished,
            processedChainedSourceTrackId,
            processedSourceMatchesChainedInput,
            processedTrackOutputIsWarming,
            suppressedProcessedPublishTrack,
          },
        );
        return processedTrack;
      }
      if (
        shouldPublishProcessedVideo &&
        !processedTrackPublishBlocked &&
        !processedTrackSuppressed &&
        !processedTrackReady &&
        processedTrack &&
        processedTrack.readyState === "live" &&
        processedTrackMatchesCurrentSource &&
        processedTrackAlreadyPublished
      ) {
        logMeetVideo("select_publish_track_processed_transition_hold", {
          processedTrack: getMeetTrackDebugSnapshot(processedTrack),
          producerTrack: getMeetTrackDebugSnapshot(producerTrack),
          rawTrack: getMeetTrackDebugSnapshot(rawTrack),
          processedSourceTrackId,
          processedOutputTrackId,
          processedDebugOutputPublished,
          processedChainedSourceTrackId,
          processedSourceMatchesChainedInput,
          processedTrackOutputIsWarming,
          suppressedProcessedPublishTrack,
        });
        return processedTrack;
      }
      if (processedTrackSuppressed) {
        logMeetVideo("skip_processed_track_suppressed_after_raw_repair", {
          processedTrack: getMeetTrackDebugSnapshot(processedTrack),
          producerTrack: getMeetTrackDebugSnapshot(producerTrack),
          suppressedProcessedPublishTrack,
          processedTrackVersion,
        });
      }
      if (processedTrack && !processedTrackReady) {
        logMeetVideo("skip_processed_track_not_ready", {
          processedTrack: getMeetTrackDebugSnapshot(processedTrack),
          producerTrack: getMeetTrackDebugSnapshot(producerTrack),
        });
      }
      if (
        processedTrackReady &&
        processedTrack?.readyState === "live" &&
        !processedTrackMatchesCurrentSource
      ) {
        logMeetVideo("skip_processed_track_source_mismatch", {
          processedTrack: getMeetTrackDebugSnapshot(processedTrack),
          rawTrack: getMeetTrackDebugSnapshot(rawTrack),
          processedSourceTrackId,
          processedOutputTrackId,
          processedDebugOutputPublished,
          processedChainedSourceTrackId,
          processedSourceMatchesChainedInput,
          processedTrackHasExplicitSourceMismatch,
          processedTrackHasExplicitOutputMismatch,
          processedTrackOutputIsWarming,
        });
      }
      if (processedTrack && processedTrack.readyState !== "live") {
        warnMeetVideo("discard_stale_processed_track", {
          processedTrack: getMeetTrackDebugSnapshot(processedTrack),
        });
        refs.processedVideoTrackRef.current = null;
      }

      logMeetVideo("select_publish_track_raw", {
        processedTrack: getMeetTrackDebugSnapshot(processedTrack),
        rawTrack: getMeetTrackDebugSnapshot(rawTrack),
        rawStream: getMeetStreamDebugSnapshot(stream ?? null),
        localStreamRef: getMeetStreamDebugSnapshot(refs.localStreamRef.current),
        processedDebugOutputPublished,
        processedChainedSourceTrackId,
        processedSourceMatchesChainedInput,
        processedTrackOutputIsWarming,
        suppressedProcessedPublishTrack,
      });
      return rawTrack;
    },
    [
      processedSourceIsLocalPreview,
      processedTrackVersion,
      processedTrackReady,
      refs.localStreamRef,
      refs.processedVideoTrackRef,
      refs.videoProducerRef,
      shouldPublishProcessedVideo,
      suppressedProcessedPublishTrackRef,
      videoEffectsDebugStats,
    ],
  );

  useEffect(() => {
    getVideoPublishTrackRef.current = getVideoPublishTrack;
    return () => {
      if (getVideoPublishTrackRef.current === getVideoPublishTrack) {
        getVideoPublishTrackRef.current = null;
      }
    };
  }, [getVideoPublishTrack]);

  const getRawVideoPublishTrack = useCallback(
    (stream?: MediaStream | null) =>
      stream?.getVideoTracks().find((track) => track.readyState === "live") ??
      refs.localStreamRef.current
        ?.getVideoTracks()
        .find((track) => track.readyState === "live") ??
      null,
    [refs.localStreamRef],
  );

  const buildMeetVideoDebugSnapshot = useCallback(
    (phase = "snapshot") => {
      const producer = refs.videoProducerRef.current;
      const producerTrack = producer?.track ?? null;
      const processedTrack = refs.processedVideoTrackRef.current;
      const rawTrack = getRawVideoPublishTrack(localStream);
      const processedSourceTrackId = getVideoEffectsDebugTrackId(
        videoEffectsDebugStats,
        "sourceTrack",
      );
      const processedOutputTrackId = getVideoEffectsDebugTrackId(
        videoEffectsDebugStats,
        "outputTrack",
      );
      const processedDebugOutputPublished =
        getVideoEffectsDebugOutputPublished(videoEffectsDebugStats);
      const processedChainedSourceTrackId = getVideoEffectsChainedSourceTrackId(
        videoEffectsDebugStats,
        rawTrack?.id ?? null,
      );
      const processedSourceMatchesRawTrack = Boolean(
        processedSourceTrackId &&
          rawTrack &&
          processedSourceTrackId === rawTrack.id,
      );
      const processedSourceMatchesChainedInput = Boolean(
        processedSourceTrackId &&
          processedChainedSourceTrackId &&
          processedSourceTrackId === processedChainedSourceTrackId,
      );
      const processedTrackHasExplicitSourceMismatch = Boolean(
        processedSourceTrackId &&
          rawTrack &&
          !processedSourceMatchesRawTrack &&
          !processedSourceMatchesChainedInput,
      );
      const processedTrackHasExplicitOutputMismatch = Boolean(
        processedOutputTrackId &&
          processedTrack &&
          processedOutputTrackId !== processedTrack.id,
      );
      const processedTrackAlreadyPublished = Boolean(
        producerTrack &&
          processedTrack &&
          producerTrack.id === processedTrack.id &&
          processedTrack.readyState === "live",
      );
      const processedTrackOutputIsWarming = Boolean(
        processedTrackHasExplicitOutputMismatch &&
          !processedDebugOutputPublished &&
          processedTrackAlreadyPublished,
      );
      const processedTrackMatchesCurrentSource = Boolean(
        rawTrack &&
          !processedTrackHasExplicitSourceMismatch &&
          (!processedTrackHasExplicitOutputMismatch ||
            processedTrackOutputIsWarming),
      );
      const shouldPublishProcessed =
        shouldPublishProcessedVideo &&
        processedTrackReady &&
        processedTrack?.readyState === "live" &&
        processedTrackMatchesCurrentSource;
      const usingProcessedTrack = Boolean(
        producerTrack &&
          processedTrack &&
          producerTrack.id === processedTrack.id,
      );
      const usingRawTrack = Boolean(
        producerTrack && rawTrack && producerTrack.id === rawTrack.id,
      );

      return {
        phase,
        timestamp: Date.now(),
        connectionState,
        meetError,
        isCameraOff,
        isMirrorCamera,
        network: connectionQualityDebugRef.current,
        adaptivePublish: adaptivePublishDebugRef.current,
        adaptiveConsumers: adaptiveConsumerDebugRef.current,
        consumerTelemetry: Array.from(
          refs.consumerTelemetryRef.current.values(),
        ),
        consumerGenerationResetVersion: 1,
        consumerGenerationResets:
          refs.consumerGenerationResetDebugRef.current.map((entry) => ({
            ...entry,
          })),
        isDocumentVisible,
        activeVideoEffectsCount,
        shouldDeferVideoEffectsPreload,
        shouldRunVideoEffects,
        videoEffects: getMeetVideoEffectsDebugSnapshot(videoEffects),
        videoEffectsStatus,
        videoEffectsError,
        videoEffectsDebugStats,
        processedTrackReady,
        processedTrackVersion,
        videoProducer: producer
          ? {
              id: producer.id,
              closed: producer.closed,
              paused: producer.paused,
              kind: producer.kind,
              track: getMeetTrackDebugSnapshot(producerTrack),
            }
          : null,
        publish: {
          shouldPublishProcessed,
          shouldPublishProcessedVideo,
          usingProcessedTrack,
          usingRawTrack,
          processedTrackMatchesCurrentSource,
          processedTrackHasExplicitSourceMismatch,
          processedTrackHasExplicitOutputMismatch,
          processedTrackOutputIsWarming,
          processedChainedSourceTrackId,
          processedSourceMatchesChainedInput,
          processedTrackMetadataPending:
            !processedSourceTrackId || !processedOutputTrackId,
          processedSourceTrackId,
          processedOutputTrackId,
          processedDebugOutputPublished,
          producerTrackLive:
            Boolean(producer) &&
            !producer?.closed &&
            producerTrack?.readyState === "live",
          producerTrackEnabled: producerTrack?.enabled ?? null,
        },
        rawTrack: getMeetTrackDebugSnapshot(rawTrack),
        processedTrack: getMeetTrackDebugSnapshot(processedTrack),
        localStream: getMeetStreamDebugSnapshot(localStream),
        localStreamRef: getMeetStreamDebugSnapshot(refs.localStreamRef.current),
        processedLocalStream: getMeetStreamDebugSnapshot(processedLocalStream),
        displayLocalStream: getMeetStreamDebugSnapshot(displayLocalStream),
      };
    },
    [
      activeVideoEffectsCount,
      adaptiveConsumerDebugRef,
      adaptivePublishDebugRef,
      connectionQualityDebugRef,
      connectionState,
      displayLocalStream,
      getRawVideoPublishTrack,
      isDocumentVisible,
      isCameraOff,
      isMirrorCamera,
      localStream,
      meetError,
      processedLocalStream,
      processedTrackReady,
      processedTrackVersion,
      refs.consumerTelemetryRef,
      refs.consumerGenerationResetDebugRef,
      refs.localStreamRef,
      refs.processedVideoTrackRef,
      refs.videoProducerRef,
      shouldPublishProcessedVideo,
      shouldRunVideoEffects,
      shouldDeferVideoEffectsPreload,
      videoEffects,
      videoEffectsError,
      videoEffectsDebugStats,
      videoEffectsStatus,
    ],
  );

  const closeLocalVideoProducerForDebug = useCallback(
    async (reason = "debug") => {
      if (!isMeetVideoDebugEnabled()) {
        return { ok: false, error: "debug video effects disabled" };
      }

      const producer = refs.videoProducerRef.current;
      if (!producer || producer.closed) {
        return {
          ok: false,
          error: "local video producer missing or already closed",
          snapshot: buildMeetVideoDebugSnapshot("debug_close_missing"),
        };
      }

      const producerId = producer.id;
      const socket = refs.socketRef.current;
      const closeAck =
        socket?.connected === true
          ? await new Promise<Record<string, unknown>>((resolve) => {
              let settled = false;
              const timeout = window.setTimeout(() => {
                if (settled) return;
                settled = true;
                resolve({ timeout: true });
              }, 5000);
              socket.emit(
                "closeProducer",
                { producerId },
                (response: Record<string, unknown> = {}) => {
                  if (settled) return;
                  settled = true;
                  window.clearTimeout(timeout);
                  resolve(response);
                },
              );
            })
          : { skipped: true, reason: "socket disconnected" };

      try {
        producer.close();
      } catch {}
      if (refs.videoProducerRef.current?.id === producerId) {
        refs.videoProducerRef.current = null;
      }

      const result = {
        ok: true,
        reason,
        producerId,
        closeAck,
        snapshot: buildMeetVideoDebugSnapshot("debug_close_done"),
      };
      logMeetVideo("debug_close_local_video_producer", result);
      return result;
    },
    [
      buildMeetVideoDebugSnapshot,
      refs.socketRef,
      refs.videoProducerRef,
    ],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const debugWindow = window as MeetVideoDebugWindow;
    if (!isMeetVideoDebugEnabled()) {
      delete debugWindow.__conclaveGetMeetVideoDebug;
      delete debugWindow.__conclaveMeetVideoDebug;
      delete debugWindow.__conclaveCloseLocalVideoProducerForDebug;
      return;
    }
    debugWindow.__conclaveGetMeetVideoDebug = () =>
      buildMeetVideoDebugSnapshot("getter");
    debugWindow.__conclaveMeetVideoDebug =
      buildMeetVideoDebugSnapshot("render");
    debugWindow.__conclaveCloseLocalVideoProducerForDebug =
      closeLocalVideoProducerForDebug;
    return () => {
      if (debugWindow.__conclaveGetMeetVideoDebug) {
        debugWindow.__conclaveMeetVideoDebug =
          buildMeetVideoDebugSnapshot("cleanup");
        delete debugWindow.__conclaveGetMeetVideoDebug;
      }
      if (
        debugWindow.__conclaveCloseLocalVideoProducerForDebug ===
        closeLocalVideoProducerForDebug
      ) {
        delete debugWindow.__conclaveCloseLocalVideoProducerForDebug;
      }
    };
  }, [buildMeetVideoDebugSnapshot, closeLocalVideoProducerForDebug]);

  useEffect(() => {
    if (connectionState !== "joined" || isCameraOff) {
      logMeetVideo("skip_replace_track_not_joined_or_camera_off", {
        connectionState,
        isCameraOff,
        processedTrackVersion,
        processedTrackReady,
      });
      return;
    }
    const initialProducer = refs.videoProducerRef.current;
    if (!initialProducer || initialProducer.closed) {
      warnMeetVideo("skip_replace_track_missing_or_closed_producer", {
        hasProducer: Boolean(initialProducer),
        producerClosed: initialProducer?.closed,
        processedTrackVersion,
        processedTrackReady,
      });
      return;
    }

    const sequence = publishTrackSwitchRef.current.sequence + 1;
    publishTrackSwitchRef.current.sequence = sequence;

    const runSwitch = async () => {
      if (publishTrackSwitchRef.current.sequence !== sequence) return;

      const producer = refs.videoProducerRef.current;
      if (!producer || producer.closed || producer.id !== initialProducer.id) {
        warnMeetVideo("skip_replace_track_producer_changed", {
          initialProducerId: initialProducer.id,
          currentProducerId: producer?.id ?? null,
          producerClosed: producer?.closed ?? null,
          processedTrackVersion,
          processedTrackReady,
        });
        return;
      }

      const publishStream = refs.localStreamRef.current ?? localStream;
      const nextTrack = getVideoPublishTrack(publishStream);
      if (!nextTrack) {
        warnMeetVideo("skip_replace_track_no_next_track", {
          producerTrack: getMeetTrackDebugSnapshot(producer.track ?? null),
          localStream: getMeetStreamDebugSnapshot(publishStream),
          processedTrackVersion,
          processedTrackReady,
        });
        return;
      }
      if (nextTrack.readyState !== "live") {
        warnMeetVideo("skip_replace_track_candidate_not_live", {
          nextTrack: getMeetTrackDebugSnapshot(nextTrack),
          producerTrack: getMeetTrackDebugSnapshot(producer.track ?? null),
          processedTrackVersion,
          processedTrackReady,
        });
        if (refs.processedVideoTrackRef.current?.id === nextTrack.id) {
          refs.processedVideoTrackRef.current = null;
        }
        return;
      }
      if (producer.track?.id === nextTrack.id) {
        logMeetVideo("skip_replace_track_same_track", {
          track: getMeetTrackDebugSnapshot(nextTrack),
          processedTrackVersion,
          processedTrackReady,
        });
        return;
      }

      logMeetVideo("replace_track_start", {
        from: getMeetTrackDebugSnapshot(producer.track ?? null),
        to: getMeetTrackDebugSnapshot(nextTrack),
        processedTrackVersion,
        processedTrackReady,
      });
      const isProcessedCandidate =
        refs.processedVideoTrackRef.current?.id === nextTrack.id;
      try {
        await producer.replaceTrack({ track: nextTrack });
        if (typeof window !== "undefined" && isMeetVideoDebugEnabled()) {
          (window as MeetVideoDebugWindow).__conclaveMeetVideoDebug =
            buildMeetVideoDebugSnapshot("replace_track_done");
        }
        logMeetVideo("replace_track_done", {
          producerTrack: getMeetTrackDebugSnapshot(producer.track ?? null),
        });
      } catch (err) {
        if (typeof window !== "undefined" && isMeetVideoDebugEnabled()) {
          (window as MeetVideoDebugWindow).__conclaveMeetVideoDebug =
            buildMeetVideoDebugSnapshot("replace_track_failed");
        }
        warnMeetVideo("replace_track_failed", {
          error:
            err instanceof Error
              ? { name: err.name, message: err.message, stack: err.stack }
              : err,
          from: getMeetTrackDebugSnapshot(producer.track ?? null),
          to: getMeetTrackDebugSnapshot(nextTrack),
        });
        logCallError("[Meets] Failed to publish processed camera track", err);
        if (!isProcessedCandidate || producer.closed) return;
        if (refs.processedVideoTrackRef.current?.id === nextTrack.id) {
          refs.processedVideoTrackRef.current = null;
        }
        if (publishTrackSwitchRef.current.sequence !== sequence) return;
        const rawFallbackTrack = getRawVideoPublishTrack(publishStream);
        if (!rawFallbackTrack || rawFallbackTrack.readyState !== "live") {
          warnMeetVideo("replace_track_raw_fallback_unavailable", {
            rawFallbackTrack: getMeetTrackDebugSnapshot(rawFallbackTrack),
            localStream: getMeetStreamDebugSnapshot(publishStream),
          });
          return;
        }
        if (producer.track?.id === rawFallbackTrack.id) {
          logMeetVideo("replace_track_raw_fallback_already_published", {
            rawFallbackTrack: getMeetTrackDebugSnapshot(rawFallbackTrack),
          });
          return;
        }
        logMeetVideo("replace_track_raw_fallback_start", {
          from: getMeetTrackDebugSnapshot(producer.track ?? null),
          to: getMeetTrackDebugSnapshot(rawFallbackTrack),
        });
        try {
          await producer.replaceTrack({ track: rawFallbackTrack });
          if (typeof window !== "undefined" && isMeetVideoDebugEnabled()) {
            (window as MeetVideoDebugWindow).__conclaveMeetVideoDebug =
              buildMeetVideoDebugSnapshot("replace_track_raw_fallback_done");
          }
          logMeetVideo("replace_track_raw_fallback_done", {
            producerTrack: getMeetTrackDebugSnapshot(producer.track ?? null),
          });
        } catch (fallbackErr) {
          warnMeetVideo("replace_track_raw_fallback_failed", {
            error:
              fallbackErr instanceof Error
                ? {
                    name: fallbackErr.name,
                    message: fallbackErr.message,
                    stack: fallbackErr.stack,
                  }
                : fallbackErr,
            rawFallbackTrack: getMeetTrackDebugSnapshot(rawFallbackTrack),
          });
        }
      }
    };

    const switchPromise = runCameraTrackOperation(runSwitch);
    publishTrackSwitchRef.current.promise = switchPromise;
  }, [
    buildMeetVideoDebugSnapshot,
    connectionState,
    getRawVideoPublishTrack,
    getVideoPublishTrack,
    isCameraOff,
    localStream,
    processedTrackVersion,
    processedTrackReady,
    refs.localStreamRef,
    refs.videoProducerRef,
    refs.processedVideoTrackRef,
    runCameraTrackOperation,
  ]);

  const { toggleHandRaised, setHandRaisedState } = useMeetHandRaise({
    isHandRaised,
    setIsHandRaised,
    isHandRaisedRef: refs.isHandRaisedRef,
    isObserverMode: isWebinarAttendee,
    socketRef: refs.socketRef,
  });

  useMeetHandRaiseSound({
    participants,
    connectionState,
    currentUserId: userId,
    isHandRaised,
    playNotificationSound,
  });

  useEffect(() => {
    setHandRaisedCommandRef.current = setHandRaisedState;
  }, [setHandRaisedState]);

  useHotkey(
    HOTKEYS.toggleCamera.keys,
    handleToggleCameraCommand,
    {
      enabled: connectionState === "joined",
      requireReset: true,
      ignoreInputs: true,
    },
  );

  useHotkey(
    HOTKEYS.toggleHandRaise.keys,
    toggleHandRaised,
    {
      enabled: connectionState === "joined",
      requireReset: true,
      ignoreInputs: true,
    },
  );

  useHotkey(HOTKEYS.toggleChat.keys, toggleChat, {
    enabled: connectionState === "joined",
    requireReset: true,
    ignoreInputs: true,
  });

  useHotkey(
    HOTKEYS.toggleParticipants.keys,
    () => setIsParticipantsOpen((prev) => !prev),
    {
      enabled: connectionState === "joined",
      requireReset: true,
      ignoreInputs: true,
    },
  );

  useHotkey(HOTKEYS.toggleScreenShare.keys, () => {
    void toggleScreenShare();
  }, {
    enabled: connectionState === "joined",
    requireReset: true,
    ignoreInputs: true,
  });

  const inviteCodeResolverRef = useRef<((value: string | null) => void) | null>(
    null,
  );
  const [isInviteCodePromptOpen, setIsInviteCodePromptOpen] = useState(false);
  const [inviteCodePromptMode, setInviteCodePromptMode] = useState<
    "meeting" | "webinar"
  >("webinar");
  const [inviteCodeInput, setInviteCodeInput] = useState("");
  const [inviteCodePromptError, setInviteCodePromptError] = useState<
    string | null
  >(null);

  const resolveInviteCodePrompt = useCallback((value: string | null) => {
    inviteCodeResolverRef.current?.(value);
    inviteCodeResolverRef.current = null;
    setIsInviteCodePromptOpen(false);
    setInviteCodeInput("");
    setInviteCodePromptError(null);
  }, []);

  const requestWebinarInviteCode = useCallback(async () => {
    return new Promise<string | null>((resolve) => {
      inviteCodeResolverRef.current = resolve;
      setInviteCodePromptMode("webinar");
      setInviteCodeInput("");
      setInviteCodePromptError(null);
      setIsInviteCodePromptOpen(true);
    });
  }, []);

  const requestMeetingInviteCode = useCallback(async () => {
    return new Promise<string | null>((resolve) => {
      inviteCodeResolverRef.current = resolve;
      setInviteCodePromptMode("meeting");
      setInviteCodeInput("");
      setInviteCodePromptError(null);
      setIsInviteCodePromptOpen(true);
    });
  }, []);

  const handleSubmitInviteCodePrompt = useCallback(() => {
    const trimmed = inviteCodeInput.trim();
    if (!trimmed) {
      setInviteCodePromptError("Invite code is required.");
      return;
    }
    resolveInviteCodePrompt(trimmed);
  }, [inviteCodeInput, resolveInviteCodePrompt]);

  const handleCancelInviteCodePrompt = useCallback(() => {
    resolveInviteCodePrompt(null);
  }, [resolveInviteCodePrompt]);

  useEffect(() => {
    return () => {
      if (inviteCodeResolverRef.current) {
        inviteCodeResolverRef.current(null);
        inviteCodeResolverRef.current = null;
      }
    };
  }, []);

  const showsCallOutcome =
    joinMode === "meeting" && !hideJoinUI && !isWebinarAttendee;
  const callJoinedAtRef = useRef<number | null>(null);
  const latestRoomIdRef = useRef(roomId);
  latestRoomIdRef.current = roomId;
  useEffect(() => {
    if (connectionState === "joined" && callJoinedAtRef.current === null) {
      callJoinedAtRef.current = Date.now();
    }
  }, [connectionState]);

  const endCall = useCallback(
    (
      kind: CallOutcomeKind,
      detail: string | null = null,
      rejoinMedia: RejoinMedia | null = null,
    ): boolean => {
      stopTts();
      const joinedAt = callJoinedAtRef.current;
      const endedRoomId = latestRoomIdRef.current.trim();
      if (!showsCallOutcome || !endedRoomId || (joinedAt === null && kind !== "endedByHost")) return false;
      callJoinedAtRef.current = null;
      setCallOutcome({
        kind,
        roomId: endedRoomId,
        detail,
        rejoinMedia,
        durationMs: joinedAt === null ? null : Date.now() - joinedAt,
      });
      return true;
    },
    [showsCallOutcome, stopTts],
  );

  const handleRemoteCallEnded = useCallback(
    (ending: RemoteCallEnding) => endCall(ending.kind, ending.detail),
    [endCall],
  );

  const handleLocalRoomEnded = useCallback(() => {
    if (endCall("endedByYou")) return;
    setSetupNotice(null);
    setMeetError(null);
    setMediaError(null);
    setWaitingMessage(null);
    setPendingNewMeetingRoomId(null);
    setCurrentIsAdmin(false);
    setRoomId("");
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  }, [endCall, setMeetError, setRoomId, setWaitingMessage]);

  const webinarConfigRef = useRef(webinarConfig);
  webinarConfigRef.current = webinarConfig;

  const handleWebinarDemoted = useCallback(
    (notification: { webinarLinkSlug?: string | null }) => {
      if (typeof window === "undefined") return;
      const slug =
        notification.webinarLinkSlug?.trim() ||
        webinarConfigRef.current?.linkSlug?.trim() ||
        "";
      const path = buildWebinarPath({ slug, clientId: resolveMeetingClientId(clientId) });
      window.location.assign(path ?? "/");
    },
    [clientId],
  );

  const socket = useMeetSocket({
    refs,
    roomId,
    setRoomId,
    isAdmin: isAdminFlag,
    setIsAdmin: setCurrentIsAdmin,
    user: currentUser,
    userId,
    adoptJoinIdentity,
    getJoinInfo,
    joinMode,
    requestWebinarInviteCode,
    requestMeetingInviteCode,
    displayNameInput,
    localStream,
    setLocalStream,
    selectedVideoInputDeviceId,
    getVideoPublishTrack,
    onPreferredVideoPublishTrackRejected:
      handlePreferredVideoPublishTrackRejected,
    dispatchParticipants,
    setDisplayNames,
    setPendingUsers,
    setConnectionState,
    setMeetError,
    setSetupNotice,
    setIsPublishingJoinMedia,
    setWaitingMessage,
    setHostUserId,
    setHostUserIds,
    setServerRestartNotice,
    setAdminNotice,
    setWebinarConfig,
    setWebinarRole,
    setWebinarSpeakerUserId,
    setWebinarQaEntries,
    setWebinarQaListFromThisConnection,
    setWebinarHandQueue,
    setIsWebinarHandRaised,
    setWebinarStageInvite,
    onWebinarDemoted: handleWebinarDemoted,
    isMuted,
    setIsMuted,
    isCameraOff,
    setIsCameraOff,
    setIsScreenSharing,
    setIsHandRaised,
    setIsRoomLocked,
    setIsNoGuests,
    setIsChatLocked,
    setMeetingConfig,
    isTtsDisabled,
    setIsTtsDisabled,
    setIsDmEnabled,
    setAreImageAttachmentsEnabled,
    setIsReactionsDisabled,
    setIsParticipantUnmuteAllowed,
    setIsParticipantVideoAllowed,
    setActiveScreenShareId,
    setActiveSpeakerId,
    setServerActiveSpeakerAvailable,
    setNetworkManagedVideoQuality,
    videoQualityRef: refs.videoQualityRef,
    mediaQualitySettingsRef,
    activeVideoEffectsCount,
    connectionQualityRef: connectionQualityDebugRef,
    dataSaverMode: effectiveDataSaverMode,
    audioOnlyMode: viewSettings.audioOnlyMode,
    updateVideoQualityRef,
    requestMediaPermissions,
    requestAudioProducerRecovery,
    requestCameraProducerRecovery,
    runCameraTrackOperation,
    prepareAudioPublishTrack,
    stopLocalTrack,
    handleLocalTrackEnded,
    playNotificationSound: playNotificationSoundForEvents,
    primeAudioOutput,
    addReaction,
    clearReactions,
    chat: {
      setChatMessages,
      setChatOverlayMessages,
      setUnreadCount,
      isChatOpenRef,
      isSenderHidden: hiddenSenders.isSenderHidden,
    },
    onTtsMessage: handleTtsMessage,
    prewarm,
    earlyConnections,
    onSocketReady: setAppsSocket,
    onLocalRoomEnded: handleLocalRoomEnded,
    onCallEnded: handleRemoteCallEnded,
    bypassMediaPermissions,
  });

  const webinarStagePath = webinarStageInvite
    ? buildMeetingPath({
        roomCode: webinarStageInvite.rejoinRoomId,
        clientId: resolveMeetingClientId(clientId),
      })
    : null;
  const handleAcceptWebinarStageInvite = useCallback(() => {
    if (webinarStagePath) window.location.assign(webinarStagePath);
  }, [webinarStagePath]);

  const declineWebinarStageInvite = socket.declineWebinarStageInvite;
  const forgetWebinarQaEntries = useCallback(
    () => setWebinarQaEntries(null),
    [setWebinarQaEntries],
  );

  const handleDismissWebinarStageInvite = useCallback(() => {
    setWebinarStageInvite(null);
    declineWebinarStageInvite();
  }, [setWebinarStageInvite, declineWebinarStageInvite]);

  useEffect(() => {
    if (viewSettings.audioOnlyMode && !isCameraOff) void toggleCamera();
    if (viewSettings.audioOnlyMode && isScreenSharing) void toggleScreenShare();
  }, [
    isCameraOff,
    isScreenSharing,
    toggleCamera,
    toggleScreenShare,
    viewSettings.audioOnlyMode,
  ]);

  useEffect(() => {
    ensureProducerTransportRef.current = socket.ensureProducerTransport;
    return () => {
      if (ensureProducerTransportRef.current === socket.ensureProducerTransport) {
        ensureProducerTransportRef.current = null;
      }
    };
  }, [socket.ensureProducerTransport]);

  useEffect(() => {
    republishScreenShareRef.current = socket.republishScreenShare;
    return () => {
      if (republishScreenShareRef.current === socket.republishScreenShare) {
        republishScreenShareRef.current = null;
      }
    };
  }, [socket.republishScreenShare]);

  useMeetAudioActivity({
    enabled: !serverActiveSpeakerAvailable,
    participants,
    localStream,
    isMuted,
    userId,
    setActiveSpeakerId,
    audioContextRef: refs.audioContextRef,
    audioAnalyserMapRef: refs.audioAnalyserMapRef,
    lastActiveSpeakerRef: refs.lastActiveSpeakerRef,
  });

  const transcript = useMeetingTranscript({
    roomId,
    isJoined: connectionState === "joined" && !isWebinarAttendee,
    currentUserId: userId,
    currentDisplayName:
      displayNameInput ||
      normalizedCurrentUserName ||
      "You",
    isMuted,
    localStream,
    participants,
    activeSpeakerId: effectiveActiveSpeakerId,
    isViewOnly: false,
    resolveDisplayName,
    getTranscriptToken: socket.getTranscriptToken,
    getTranscriptSfuRelayStatus: socket.getTranscriptSfuRelayStatus,
    startTranscriptSfuRelay: socket.startTranscriptSfuRelay,
    stopTranscriptSfuRelay: socket.stopTranscriptSfuRelay,
    agreedCompanies,
    agreeAfterRefusal,
  });

  const transcriptActive = transcript.isLive || transcript.isPaused;
  useEffect(() => {
    assistantContextRef.current = {
      transcript: transcriptActive
        ? formatTranscriptForAssistant(transcript.allSegments)
        : "",
      transcriptActive,
    };
  }, [transcriptActive, transcript.allSegments]);

  const {
    browserState,
    browserLink,
    isAvailable: isBrowserServiceAvailable,
    isLaunching: isBrowserLaunching,
    launchError: browserLaunchError,
    failedCommand: browserFailedCommand,
    launchBrowser,
    navigateTo: navigateBrowser,
    closeBrowser,
    clearError: clearBrowserError,
  } = useSharedBrowser({
    socketRef: refs.socketRef,
    sfuUrlRef: refs.sfuUrlRef,
    isAdmin: canModerateMeeting,
    isConnected: connectionState === "joined",
  });
  const showBrowserControls = Boolean(
    browserState?.active || isBrowserServiceAvailable,
  );

  const roomAi = useRoomAi(appsSocket, connectionState === "joined" && !isWebinarAttendee, userId, canModerateMeeting, roomId);
  useEffect(() => { roomAiRef.current = roomAi; }, [roomAi]);
  const areNotesKnown = transcript.isSessionKnown && roomAi.ready;
  const liveNotesNotice = useLiveNotesNotice({
    roomId,
    hasLeft: connectionState === "disconnected",
    session: transcript.session,
    companies: areNotesKnown ? companiesInUse(transcript.session, roomAi.state) : null,
    selectedCompanies: areNotesKnown
      ? selectedNotesCompanies(transcript.session, roomAi.state)
      : null,
    onOwnChange: roomAi.onOwnChange,
    agreedNotes: transcript.agreedNotes,
  });
  const agreedVoiceCompanies = useCallback(() => agreedCompanies("voiceAssistant"), [agreedCompanies]);
  const voiceAgent = useVoiceAgentParticipant({
    roomAi,
    agreedCompanies: agreedVoiceCompanies,
    hostSocketRef: refs.socketRef,
    roomId,
    isJoined: connectionState === "joined",
    isAdmin: canModerateMeeting,
    isMuted,
    activeSpeakerId,
    localUserId: userId,
    localStream,
    participants,
    recentMessages: chatMessages,
    transcriptSegments: transcript.allSegments,
    isTranscriptActive: transcriptActive,
    meetingMinutes: transcriptActive ? transcript.minutes : null,
    resolveDisplayName,
  });

  const {
    start: startVoiceAgent,
    stop: stopVoiceAgent,
    clearError: clearVoiceAgentError,
    isStarting: isVoiceAgentStarting,
    isRunning: isVoiceAgentRunning,
    errorCode: voiceAgentErrorCode,
  } = voiceAgent;

  const voiceAssistantNotice = useVoiceAssistantNotice(participants, voiceAgent.seatSession);

  const confirmVoiceAssistant = useCallback(
    (signal: AbortSignal) => confirmAiUse("voiceAssistant", VOICE_ASSISTANT_COMPANIES, signal),
    [confirmAiUse],
  );
  const onVoiceReady = useCallback((key: VoiceKey | null) => {
    if (key) storeVoiceAgentKey(key.apiKey, key.remember);
    setIsVoiceAgentDialogOpen(true);
    void startVoiceAgent(key?.apiKey);
  }, [startVoiceAgent]);
  const {
    start: startSharedVoice,
    cancel: cancelVoiceKeyStart,
    pending: isVoiceKeySharing,
    error: voiceKeyShareError,
  } = useSharedVoiceStart(roomAi, `${roomId}:${connectionState}`, confirmVoiceAssistant, onVoiceReady);
  const handleStartVoiceAgent = useCallback(() => {
    clearVoiceAgentError();
    if (roomAi.state.openai.source) {
      void startSharedVoice(null);
      return;
    }
    cancelVoiceKeyStart();
    setIsVoiceAgentDialogOpen(true);
  }, [clearVoiceAgentError, cancelVoiceKeyStart, startSharedVoice, roomAi.state.openai.source]);

  const handleCloseVoiceAgentDialog = useCallback(() => {
    cancelVoiceKeyStart();
    setIsVoiceAgentDialogOpen(false);
    stopVoiceAgent();
    clearVoiceAgentError();
  }, [cancelVoiceKeyStart, clearVoiceAgentError, stopVoiceAgent]);

  useEffect(() => {
    if (isVoiceAgentRunning) setIsVoiceAgentDialogOpen(false);
  }, [isVoiceAgentRunning]);

  useEffect(() => {
    if (voiceAgentErrorCode !== "invalid-key") return;
    clearStoredVoiceAgentKey();
    setIsVoiceAgentDialogOpen(true);
  }, [voiceAgentErrorCode]);

  const handleStopVoiceAgent = useCallback(() => {
    cancelVoiceKeyStart();
    setIsVoiceAgentDialogOpen(false);
    stopVoiceAgent();
  }, [cancelVoiceKeyStart, stopVoiceAgent]);

  const { mounted } = useMeetLifecycle({
    cleanup: socket.closeConnection,
    abortControllerRef: refs.abortControllerRef,
  });

  const isMobile = useIsMobile();
  const [hasEnteredMeetingSurface, setHasEnteredMeetingSurface] =
    useState(false);
  const shouldResetMeetingSurfaceOnDisconnectRef = useRef(false);

  useEffect(() => {
    if (connectionState === "joined") {
      shouldResetMeetingSurfaceOnDisconnectRef.current = false;
      setHasEnteredMeetingSurface(true);
      return;
    }
    if (connectionState === "waiting") {
      shouldResetMeetingSurfaceOnDisconnectRef.current = false;
      setHasEnteredMeetingSurface(false);
      return;
    }
    if (
      connectionState === "disconnected" &&
      (shouldResetMeetingSurfaceOnDisconnectRef.current ||
        refs.intentionalDisconnectRef.current)
    ) {
      shouldResetMeetingSurfaceOnDisconnectRef.current = false;
      setHasEnteredMeetingSurface(false);
    }
  }, [connectionState, refs.intentionalDisconnectRef]);

  const joinRoomById = socket.joinRoomById;
  useEffect(() => {
    if (!roomToJoinAsIssued) return;
    setRoomToJoinAsIssued(null);
    void joinRoomById(roomToJoinAsIssued);
  }, [joinRoomById, roomToJoinAsIssued]);
  const retryReconnect = socket.retryReconnect;
  const inCallAlerts = deriveInCallAlerts({
    meetError,
    mediaPathHealth: socket.mediaPathHealth,
  });
  const reconnectRecoveryStatus = socket.reconnectRecoveryStatus;
  const getMeetingConfig = socket.getMeetingConfig;
  const getWebinarConfig = socket.getWebinarConfig;

  useEffect(() => {
    if (connectionState !== "joined") return;
    if (!canModerateMeeting) return;
    void getMeetingConfig?.();
    void getWebinarConfig?.();
  }, [connectionState, canModerateMeeting, getMeetingConfig, getWebinarConfig]);

  const handleGoHome = useCallback(() => {
    handleStopVoiceAgent();
    socket.cleanup();
    setMeetError(null);
    setMediaError(null);
    setSetupNotice(null);
    setWaitingMessage(null);
    setPendingNewMeetingRoomId(null);
    setCurrentIsAdmin(false);
    setRoomId("");
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  }, [
    handleStopVoiceAgent,
    setMeetError,
    setRoomId,
    setWaitingMessage,
    socket.cleanup,
  ]);

  const startNewMeeting = useCallback((keepAudioOnly: boolean) => {
    const targetRoomId = generateRoomCode();
    markMeetingCreatedHere(targetRoomId);
    const pendingMediaIntent = publishIntent(refs.deviceIntents.get());
    const skipMutedMicWarmup = refs.skipMutedMicWarmupRef.current;
    handleStopVoiceAgent();
    socket.cleanup();
    refs.deviceIntents.dispatch({
      type: "set",
      audio: pendingMediaIntent.isMicOn,
      video: pendingMediaIntent.isCameraOn,
    });
    refs.skipMutedMicWarmupRef.current = skipMutedMicWarmup;
    if (!keepAudioOnly) {
      setViewSettings((settings) => ({ ...settings, audioOnlyMode: false }));
    }
    setMeetError(null);
    setMediaError(null);
    setSetupNotice(null);
    setWaitingMessage(null);
    setCurrentIsAdmin(true);
    setRoomId(targetRoomId);
    setPendingNewMeetingRoomId(targetRoomId);
  }, [
    handleStopVoiceAgent,
    refs.deviceIntents,
    refs.skipMutedMicWarmupRef,
    setMeetError,
    setRoomId,
    setWaitingMessage,
    socket.cleanup,
  ]);

  const handleStartNewMeeting = useCallback(() => startNewMeeting(false), [startNewMeeting]);

  useEffect(() => {
    if (!pendingNewMeetingRoomId || !isAdminFlag) return;
    const targetRoomId = pendingNewMeetingRoomId;
    setPendingNewMeetingRoomId(null);
    void joinRoomById(targetRoomId);
  }, [isAdminFlag, joinRoomById, pendingNewMeetingRoomId]);

  const leaveRoom = useCallback(() => {
    const rejoinMedia: RejoinMedia = {
      isMicOn: !isMuted,
      isCameraOn: !isCameraOff,
      isAudioOnly: viewSettings.audioOnlyMode,
      microphoneId: selectedAudioInputDeviceId,
      cameraId: selectedVideoInputDeviceId,
    };
    const kind = connectionState === "joined" ? "left" : "connectionLost";
    handleStopVoiceAgent();
    playNotificationSoundForEvents("leave");
    shouldResetMeetingSurfaceOnDisconnectRef.current = true;
    socket.cleanup();
    setSetupNotice(null);
    setViewSettings((settings) => ({ ...settings, audioOnlyMode: false }));
    setIsCameraOff(true);
    setIsMuted(true);
    endCall(kind, null, rejoinMedia);
  }, [
    connectionState,
    endCall,
    handleStopVoiceAgent,
    isCameraOff,
    isMuted,
    playNotificationSoundForEvents,
    selectedAudioInputDeviceId,
    selectedVideoInputDeviceId,
    setIsCameraOff,
    setIsMuted,
    socket.cleanup,
    viewSettings.audioOnlyMode,
  ]);

  useEffect(() => {
    leaveRoomCommandRef.current = leaveRoom;
  }, [leaveRoom]);

  const reconnectPhase = reconnectRecoveryStatus?.phase;
  const failureRecoverable = meetError?.recoverable;
  useEffect(() => {
    const ended = reconnectEndedCall({
      phase: reconnectPhase,
      connectionState,
      wasInCall: callJoinedAtRef.current !== null,
      showsOutcome: showsCallOutcome,
      recoverable: failureRecoverable,
    });
    if (ended) leaveRoomCommandRef.current?.();
  }, [connectionState, failureRecoverable, reconnectPhase, showsCallOutcome]);

  const toggleBrowserAudio = useCallback(() => {
    if (browserAudioNeedsGesture) {
      setBrowserAudioNeedsGesture(false);
      setIsBrowserAudioMuted(false);
      setBrowserAudioPlaybackAttempt((attempt) => attempt + 1);
      return;
    }
    setBrowserAudioNeedsGesture(false);
    if (isBrowserAudioMuted) {
      setBrowserAudioPlaybackAttempt((attempt) => attempt + 1);
    }
    setIsBrowserAudioMuted((prev) => !prev);
  }, [browserAudioNeedsGesture, isBrowserAudioMuted, setIsBrowserAudioMuted]);

  const handleBrowserAudioAutoplayBlocked = useCallback(() => {
    setBrowserAudioNeedsGesture(true);
  }, []);
  const handleBrowserAudioPlaybackStarted = useCallback(() => {
    setBrowserAudioNeedsGesture(false);
  }, []);

  const screenTrack = refs.screenProducerRef.current?.track;
  const localScreenShareStream = useMemo(() => {
    if (!screenTrack) return null;
    return new MediaStream([screenTrack]);
  }, [screenTrack]);

  const { presentationStream, presenterName, presentationProducerId } =
    useMemo(() => {
      let nextStream: MediaStream | null = null;
      let nextPresenterName = "";
      let nextProducerId: string | null = null;

      if (isScreenSharing && localScreenShareStream) {
        nextStream = localScreenShareStream;
        nextPresenterName = "You";
        nextProducerId =
          refs.screenProducerRef.current?.id ?? activeScreenShareId ?? null;
      } else if (activeScreenShareId) {
        let matchedStream: MediaStream | null = null;
        let matchedName = "";
        let matchedProducerId: string | null = null;
        let anyStream: MediaStream | null = null;
        let anyName = "";
        let anyProducerId: string | null = null;
        for (const participant of participants.values()) {
          if (!participant.screenShareStream) continue;
          if (!anyStream) {
            anyStream = participant.screenShareStream;
            anyName = resolveDisplayName(participant.userId);
            anyProducerId = participant.screenShareProducerId;
          }
          if (participant.screenShareProducerId === activeScreenShareId) {
            matchedStream = participant.screenShareStream;
            matchedName = resolveDisplayName(participant.userId);
            matchedProducerId = participant.screenShareProducerId;
            break;
          }
        }
        nextStream = matchedStream ?? anyStream;
        nextPresenterName = matchedStream ? matchedName : anyName;
        nextProducerId = matchedProducerId ?? anyProducerId;
      }

      return {
        presentationStream: nextStream,
        presenterName: nextPresenterName,
        presentationProducerId: nextProducerId,
      };
    }, [
      activeScreenShareId,
      isScreenSharing,
      localScreenShareStream,
      participants,
      refs.screenProducerRef,
      resolveDisplayName,
    ]);

  useMeetPictureInPicture({
    isJoined: connectionState === "joined",
    localStream: displayLocalStream,
    participants,
    activeSpeakerId: effectiveActiveSpeakerId,
    presentationStream,
    presenterName,
    currentUserId: userId,
    isCameraOff,
    userEmail,
    getDisplayName: resolveDisplayName,
  });

  const { isPopoutActive, isPopoutSupported, openPopout, closePopout } =
    useMeetPopout({
      isJoined: connectionState === "joined",
      localStream: displayLocalStream,
      participants,
      activeSpeakerId: effectiveActiveSpeakerId,
      currentUserId: userId,
      isCameraOff,
      isCameraHeldBack,
      isMuted,
      isMicrophoneUnmuteDisabled: isParticipantMicrophoneActivationBlocked,
      isCameraEnableDisabled: isParticipantCameraActivationBlocked,
      mirrorLocalPreview,
      getDisplayName: resolveDisplayName,
      onToggleMute: () => {
        void toggleMute();
      },
      onToggleCamera: () => {
        void toggleCamera();
      },
      onLeave: () => {
        leaveRoom();
      },
    });

  useHotkey(HOTKEYS.toggleLockMeeting.keys, () => {
    if (canModerateMeeting) {
      void socket.toggleRoomLock(!isRoomLocked);
    }
  }, {
    enabled: connectionState === "joined",
    requireReset: true,
    ignoreInputs: true,
  });

  useHotkey(HOTKEYS.toggleMiniView.keys, () => {
    if (isPopoutActive) {
      closePopout();
    } else if (isPopoutSupported) {
      void openPopout();
    }
  }, {
    enabled: connectionState === "joined",
    requireReset: true,
    ignoreInputs: true,
  });

  const selfConnectionStats = useConnectionQuality({
    producerTransportRef: refs.producerTransportRef,
    consumerTransportRef: refs.consumerTransportRef,
    enabled: connectionState === "joined",
  });
  connectionQualityDebugRef.current = selfConnectionStats;
  useCallQualityMetrics({
    connectionState,
    meetError,
    reconnectRecoveryStatus,
    admittedAt: socket.admittedAt,
    reconnectInFlight: socket.reconnectInFlight,
    participantCount,
    joinMode: isWebinarAttendee ? "webinar_attendee" : "meeting",
    consumerTransportRef: refs.consumerTransportRef,
    cameraProducerRef: refs.videoProducerRef,
    videoQualityRef: refs.videoQualityRef,
  });
  const {
    receiveAdaptationQuality: selfReceiveAdaptationQuality,
    receiveEmergencyMode: selfReceiveEmergencyMode,
  } = selfConnectionStats;
  const browserAllowsFairWebcamLayerRecovery =
    selfConnectionStats.browserNetwork.supported &&
    selfConnectionStats.rtcReceiveQuality !== "unknown" &&
    !selfConnectionStats.receiveContinuityRisk;
  const webcamReceiverCapacityProofCache = useWebcamReceiverCapacityProof({
    enabled: connectionState === "joined",
    roomId,
    socket: refs.socketRef.current,
  });
  useWebcamTopLayerDemand({
    enabled: connectionState === "joined",
    roomId,
    socket: refs.socketRef.current,
    videoProducerRef: refs.videoProducerRef,
  });
  useWeakUplinkCamera({
    connectionState,
    isCameraOff,
    producerTransportRef: refs.producerTransportRef,
    videoProducerRef: refs.videoProducerRef,
    onPause: socket.forgetCameraDelivery,
    onHeldBackChange: setIsCameraHeldBack,
  });
  const soleReceiverCapacityProof = selectActiveWebcamReceiverCapacityProof(
    webcamReceiverCapacityProofCache,
    {
      roomId,
      producerId: refs.videoProducerRef.current?.id ?? null,
    },
    typeof performance === "undefined" ? 0 : performance.now(),
  );
  const producerTransportId = refs.producerTransportRef.current?.id ?? null;
  const setProducerTransportNetworkProfile = useMemo(
    () =>
      createProducerTransportNetworkProfileSetter(
        refs.socketRef,
        refs.producerTransportRef,
      ),
    [refs.socketRef, refs.producerTransportRef],
  );
  const requestWebcamProducerKeyFrame = useCallback(
    (producerId: string): Promise<void> => {
      const socket = refs.socketRef.current;
      const webcamProducer = refs.videoProducerRef.current;
      if (!socket?.connected) {
        return Promise.reject(new Error("Socket not connected"));
      }
      if (
        !webcamProducer ||
        webcamProducer.closed ||
        webcamProducer.id !== producerId
      ) {
        return Promise.reject(new Error("Webcam producer not found"));
      }

      return new Promise((resolve, reject) => {
        let settled = false;
        const timeoutId = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error("Producer key-frame acknowledgement timed out"));
        }, PRODUCER_TRANSPORT_PROFILE_ACK_TIMEOUT_MS);
        const settle = (response?: {
          success?: true;
          requestedConsumerCount?: number;
          error?: string;
        }) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          if (response?.error) {
            reject(new ServerError(response.error));
            return;
          }
          if (response?.success !== true) {
            reject(new Error("Invalid producer key-frame acknowledgement"));
            return;
          }
          resolve();
        };

        try {
          socket.emit(
            SFU_EVENTS.clientToServer.requestProducerKeyFrame,
            { producerId },
            settle,
          );
        } catch (error) {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
    [refs.socketRef, refs.videoProducerRef],
  );
  useAdaptiveConsumerPreferences({
    refs,
    enabled: connectionState === "joined",
    connectionQuality: selfReceiveAdaptationQuality,
    emergencyMode: selfReceiveEmergencyMode,
    receiveContinuityRisk: selfConnectionStats.receiveContinuityRisk,
    browserAllowsFairWebcamLayerRecovery,
    availableIncomingBitrateBps: selfConnectionStats.availableIncomingBitrate,
    activeSpeakerId: effectiveActiveSpeakerId,
    dataSaverMode: effectiveDataSaverMode,
    isDocumentVisible,
    debugStateRef: adaptiveConsumerDebugRef,
    onVideoAdaptivePauseStateChange: handleVideoAdaptivePauseStateChange,
  });
  useAdaptivePublishQuality({
    enabled: connectionState === "joined",
    availableOutgoingBitrateBps: selfConnectionStats.availableOutgoingBitrate,
    publishCpuLimited: selfConnectionStats.publishMedia.video.cpuLimited,
    dataSaverMode: effectiveDataSaverMode,
    soleReceiverCapacityProof,
    receiverCapacityProofCache: webcamReceiverCapacityProofCache,
    roomId,
    isCameraOff,
    isCameraHeldBack,
    participantCount,
    audioProducerRef: refs.audioProducerRef,
    videoProducerRef: refs.videoProducerRef,
    screenProducerRef: refs.screenProducerRef,
    screenAudioProducerRef: refs.screenAudioProducerRef,
    videoQualityRef: refs.videoQualityRef,
    localStreamRef: refs.localStreamRef,
    mediaQualitySettingsRef,
    activeVideoEffectsCount,
    networkManagedVideoQualityRef,
    setVideoQuality: setNetworkManagedVideoQuality,
    updateVideoQualityRef,
    replaceWebcamProducerTopology,
    refreshScreenAudioProducerForNetworkProfile,
    producerTransportId,
    setProducerTransportNetworkProfile,
    requestWebcamProducerKeyFrame,
    debugStateRef: adaptivePublishDebugRef,
  });

  const [enterAction, setEnterAction] = useState<"new" | "join" | null>(null);
  const [enterErrored, setEnterErrored] = useState(false);

  const handleEnterMeetingStart = useCallback(
    (action: "new" | "join") => {
      setMeetError(null);
      setSetupNotice(null);
      setEnterErrored(false);
      setEnterAction(action);
    },
    [setMeetError],
  );

  const handleEnterRetry = useCallback(() => {
    setMeetError(null);
    setSetupNotice(null);
    setEnterErrored(false);
    setConnectionState("connecting");
    if (enterAction === "new") {
      startNewMeeting(true);
    } else if (roomId) {
      void joinRoomById(roomId);
    }
  }, [
    enterAction,
    joinRoomById,
    startNewMeeting,
    roomId,
    setConnectionState,
    setMeetError,
  ]);

  // "Check your meeting code": the visitor chose to start a meeting of their
  // own. It gets a code of its own too, so it is never mistaken for the
  // meeting the code they followed belongs, or belonged, to.
  const handleStartMeetingInstead = useCallback(() => {
    setEnterErrored(false);
    setEnterAction("new");
    startNewMeeting(true);
  }, [startNewMeeting]);

  const handleEnterDismiss = useCallback(() => {
    setEnterAction(null);
    setEnterErrored(false);
    setMeetError(null);
    setSetupNotice(null);
    setConnectionState("disconnected");
  }, [setConnectionState, setMeetError]);

  useEffect(() => {
    if (!enterAction) return;
    if (connectionState === "joined" || connectionState === "waiting") {
      setEnterAction(null);
      setEnterErrored(false);
      return;
    }
    setEnterErrored(connectionState === "error" || Boolean(meetError));
  }, [enterAction, connectionState, meetError]);

  useEffect(() => {
    if (!enterAction || enterErrored) return;
    const timeout = window.setTimeout(() => {
      setEnterAction(null);
      setEnterErrored(false);
    }, 20000);
    return () => window.clearTimeout(timeout);
  }, [enterAction, enterErrored]);

  const isMicrophoneStarting =
    connectionState === "joined" &&
    !isMuted &&
    (isPublishingJoinMedia || !socket.isSendPathOpen);
  const isJoined = shouldRetainMeetingSurface({
    connectionState,
    hasEnteredMeetingSurface,
    intentionalDisconnect: refs.intentionalDisconnectRef.current,
  });
  useScreenWakeLock({ enabled: isJoined });
  useMeetingAddress({
    enabled: enableRoomRouting,
    joinMode,
    connectionState,
    roomId,
  });

  // Where the tab last stood, kept across the states it passes through
  // while reconnecting.
  const [lastSettledState, setLastSettledState] = useState(connectionState);
  const settledState = settledConnectionState(lastSettledState, connectionState);
  if (settledState !== lastSettledState) setLastSettledState(settledState);

  if (!mounted) return null;

  const isRoomNotFound = enterErrored && meetError?.code === "ROOM_NOT_FOUND";
  const isLoading =
    connectionState === "connecting" ||
    connectionState === "joining" ||
    connectionState === "reconnecting" ||
    connectionState === "waiting";

  const renderWithApps = (content: React.ReactNode) => (
    <>
      {shouldRunVideoEffects ? (
        <VideoEffectsBridge
          sourceStream={videoEffectsSourceStream}
          effects={videoEffects}
          processedVideoTrackRef={refs.processedVideoTrackRef}
          framingRecenterToken={framingRecenterToken}
          mirrorOutput={false}
          onStateChange={handleVideoEffectsBridgeStateChange}
        />
      ) : null}
      <AppsProvider
        socket={appsSocket}
        apps={MEETING_APPS}
        user={appsUser}
        participants={appsParticipants}
        isAdmin={canModerateMeeting}
        isReadOnly={isReadOnlyObserver}
      >
        <GameProvider
          socket={appsSocket}
          user={appsUser}
          isAdmin={canModerateMeeting}
          isReadOnly={isReadOnlyObserver}
          aiConsent={gameAiConsent}
        >
          <AuthorityProvider
            socket={appsSocket}
            joined={connectionState === "joined"}
          >
            <MeetVolumeProvider
              meetVolume={meetVolume}
              setMeetVolume={setMeetVolume}
            >
              <PersonSafetyProvider
                senders={hiddenSenders}
                submitReport={submitMeetingReport}
              >
                <GameAnswersConsent
                  request={aiConsentRequest}
                  askAiUse={askAiUse}
                  {...gameAnswers}
                >
                  {content}
                </GameAnswersConsent>
              </PersonSafetyProvider>
              <AiConsentDialog request={aiConsentRequest} answer={answerAiConsent} />
            </MeetVolumeProvider>
          </AuthorityProvider>
        </GameProvider>
      </AppsProvider>
      <MeetingEnterOverlay
        show={enterAction !== null}
        action={enterAction}
        error={
          enterErrored
            ? (meetError ?? mediaError ?? {
                code: "UNKNOWN",
                message: "",
                recoverable: true,
              })
            : null
        }
        roomId={roomId}
        dismissLabel={
          isRoomNotFound && forceJoinOnly
            ? "Return to home screen"
            : "Back to setup"
        }
        onRetry={handleEnterRetry}
        onDismiss={
          isRoomNotFound && forceJoinOnly ? handleGoHome : handleEnterDismiss
        }
        onStartNewMeeting={isRoomNotFound ? handleStartMeetingInstead : undefined}
      />
    </>
  );
  const inviteCodePromptTitle =
    inviteCodePromptMode === "meeting"
      ? "Meeting Invite Code"
      : "Webinar Invite Code";
  const inviteCodePromptMessage =
    inviteCodePromptMode === "meeting"
      ? "Enter the invite code to join this meeting."
      : "Enter the invite code to join this webinar.";
  const inviteCodePrompt = isInviteCodePromptOpen ? (
    <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/75 px-4">
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#111111] p-5 shadow-2xl">
        <h2 className="text-sm font-semibold text-[#fafafa]">
          {inviteCodePromptTitle}
        </h2>
        <p className="mt-1 text-xs text-[#fafafa]/75">
          {inviteCodePromptMessage}
        </p>
        <input
          value={inviteCodeInput}
          onChange={(event) => {
            setInviteCodeInput(event.target.value);
            if (inviteCodePromptError) {
              setInviteCodePromptError(null);
            }
          }}
          autoFocus
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Invite code"
          className="mt-4 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm text-[#fafafa] outline-none focus:border-[#fafafa]/35"
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              handleSubmitInviteCodePrompt();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              handleCancelInviteCodePrompt();
            }
          }}
        />
        {inviteCodePromptError ? (
          <p className="mt-2 text-xs text-[#F95F4A]">{inviteCodePromptError}</p>
        ) : null}
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleCancelInviteCodePrompt}
            className="rounded-xl border border-white/15 px-3 py-2 text-[11px] uppercase tracking-[0.14em] text-[#fafafa]/82 transition-colors hover:border-white/25 hover:text-[#fafafa]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmitInviteCodePrompt}
            className="rounded-xl bg-[#F95F4A] px-3 py-2 text-[11px] uppercase tracking-[0.14em] text-white transition-opacity hover:opacity-90"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  ) : null;
  const voiceAgentKeyPrompt = (
    <VoiceAgentDialog
      open={isVoiceAgentDialogOpen}
      isStarting={isVoiceAgentStarting || isVoiceKeySharing}
      error={voiceKeyShareError ?? voiceAgent.error}
      onStart={(apiKey, remember) => void startSharedVoice({ apiKey, remember })}
      onClose={handleCloseVoiceAgentDialog}
    />
  );

  if (callOutcome) {
    const outcome = callOutcome;
    const rejoinDestination = { roomId: outcome.roomId, clientId: resolveMeetingClientId(clientId) };
    const rejoinPath = buildMeetingPath({ roomCode: rejoinDestination.roomId, clientId: rejoinDestination.clientId });
    return renderWithApps(
      <MeetingOutcomeScreen
        outcome={outcome}
        onRejoin={rejoinPath ? () => {
          if (outcome.rejoinMedia) {
            saveRejoinIntent(
              rejoinDestination,
              outcome.rejoinMedia,
            );
          }
          window.location.assign(rejoinPath);
        } : undefined}
        onReturnHome={() => window.location.assign("/")}
        onRate={(rating) => {
          if (outcome.durationMs === null) return;
          telemetry.capture("meet_call_rated", {
            rating,
            outcome: outcome.kind,
            durationSeconds: Math.round(outcome.durationMs / 1000),
          });
        }}
      />,
    );
  }

  if (isKnocking(connectionState, settledState)) {
    return renderWithApps(
      <MeetsWaitingScreen
        waitingMessage={waitingMessage}
        roomId={roomId}
        isAdmin={canModerateMeeting}
      />,
    );
  }

  return renderWithApps(
    <div className="flex flex-col h-full w-full bg-[#18181b] text-white">
      <MeetsHeader isJoined={isJoined} />
      <MeetsMainContent
        awaitingTopicConsent={aiConsentRequest?.use === "gameQuestions"}
        mediaBlockedNotice={
          connectionState === "joined" && inCallAlerts.mediaBlocked ? (
            <MeetsErrorBanner
              meetError={MEDIA_BLOCKED_ALERT}
              onDismiss={() => {}}
              primaryActionLabel="Try again"
              onPrimaryAction={() => void retryReconnect()}
              collapseOnDismiss
            />
          ) : null
        }
        errorNotice={
          connectionState === "joined" && inCallAlerts.error ? (
            <MeetsErrorBanner
              meetError={inCallAlerts.error}
              onDismiss={() => setMeetError(null)}
            />
          ) : null
        }
        mediaErrorNotice={
          connectionState === "joined" && mediaError ? (
            <MeetsErrorBanner
              meetError={mediaError}
              onDismiss={() => setMediaError(null)}
              primaryActionLabel={canRetryMedia ? "Try again" : undefined}
              onPrimaryAction={canRetryMedia ? handleRetryMedia : undefined}
            />
          ) : null
        }
        roomAi={roomAi}
        isJoined={isJoined}
        isMobile={isMobile}
        viewSettings={viewSettings}
        onViewSettingsChange={setViewSettings}
        connectionState={connectionState}
        isLoading={isLoading}
        roomId={roomId}
        setRoomId={setRoomId}
        joinRoomById={joinRoomById}
        retryReconnect={retryReconnect}
        reconnectRecoveryStatus={reconnectRecoveryStatus}
        hideJoinUI={hideJoinUI || joinMode === "webinar_attendee"}
        isWebinarAttendee={isWebinarAttendee}
        enableRoomRouting={enableRoomRouting}
        forceJoinOnly={forceJoinOnly}
        clientId={clientId}
        user={currentUser}
        userEmail={userEmail}
        isAdmin={canModerateMeeting}
        showPermissionHint={showPermissionHint}
        availableRooms={availableRooms}
        refreshRooms={refreshRooms}
        displayNameInput={displayNameInput}
        setDisplayNameInput={setDisplayNameInput}
        presentationStream={presentationStream}
        presenterName={presenterName || ""}
        presentationProducerId={presentationProducerId}
        screenShareControlState={screenShareControlState}
        screenShareCaptureController={refs.screenShareCaptureControllerRef.current}
        localStream={displayLocalStream}
        videoEffects={videoEffects}
        onVideoEffectsChange={setVideoEffects}
        onVideoEffectsRecenter={() =>
          setFramingRecenterToken((token) => token + 1)
        }
        videoEffectsStatus={videoEffectsStatus}
        videoEffectsError={videoEffectsError}
        videoEffectsDebugStats={videoEffectsDebugStats}
        activeVideoEffectsCount={activeVideoEffectsCount}
        deferVideoEffectsPreload={shouldDeferVideoEffectsPreload}
        cameraPreviewStream={cameraPreviewDisplayStream}
        isCameraPreviewStarting={cameraPreview.isStarting}
        cameraPreviewError={cameraPreview.error}
        onStartCameraPreview={cameraPreview.start}
        onStopCameraPreview={stopCameraPreview}
        connectionStats={selfConnectionStats}
        onDevCameraStreamChange={setDevCameraStream}
        onPrejoinMediaCommit={handlePrejoinMediaCommit}
        isCameraOff={isCameraOff}
        isCameraHeldBack={isCameraHeldBack}
        isMuted={isMuted}
        isMicrophoneStarting={isMicrophoneStarting}
        isHandRaised={isHandRaised}
        participants={participants}
        isMirrorCamera={isMirrorCamera}
        mirrorLocalPreview={mirrorLocalPreview}
        onToggleMirror={() => setIsMirrorCamera((prev) => !prev)}
        mediaQualitySettings={mediaQualitySettings}
        onMediaQualitySettingsChange={setMediaQualitySettings}
        selectedAudioInputDeviceId={selectedAudioInputDeviceId}
        selectedAudioOutputDeviceId={selectedAudioOutputDeviceId}
        ttsSystemVoices={availableSystemVoices}
        selectedTtsSystemVoiceUri={selectedSystemVoiceUri}
        onTtsSystemVoiceChange={setSelectedSystemVoiceUri}
        clonedTtsVoice={clonedVoice}
        onClonedTtsVoiceChange={saveClonedVoice}
        onClonedTtsVoiceClear={clearClonedVoice}
        onAllowOwnVoice={allowOwnVoice}
        canCloneTtsVoice={Boolean(currentUser?.id && currentUser?.email)}
        ttsVoiceOwnerName={
          normalizedCurrentUserName || displayNameInput || "My voice"
        }
        selectedVideoInputDeviceId={selectedVideoInputDeviceId}
        onAudioInputDeviceChange={handleAudioInputDeviceChange}
        onAudioOutputDeviceChange={handleAudioOutputDeviceChange}
        onVideoInputDeviceChange={handleVideoInputDeviceSelect}
        isNoiseCancellationEnabled={isNoiseCancellationEnabled}
        onToggleNoiseCancellation={() =>
          setIsNoiseCancellationEnabled((value) => !value)
        }
        activeSpeakerId={effectiveActiveSpeakerId}
        currentUserId={userId}
        audioOutputDeviceId={selectedAudioOutputDeviceId}
        activeScreenShareId={activeScreenShareId}
        isScreenSharing={isScreenSharing}
        isChatOpen={isChatOpen}
        unreadCount={unreadCount}
        reactionOptions={reactionOptions}
        toggleMute={toggleMute}
        toggleCamera={toggleCamera}
        toggleScreenShare={toggleScreenShare}
        toggleChat={toggleChat}
        toggleHandRaised={toggleHandRaised}
        sendReaction={sendReaction}
        leaveRoom={leaveRoom}
        endRoomForEveryone={
          canModerateMeeting ? socket.endRoomForEveryone : undefined
        }
        onGoHome={handleGoHome}
        onStartNewMeeting={
          joinMode === "meeting" ? handleStartNewMeeting : undefined
        }
        onEnterMeetingStart={handleEnterMeetingStart}
        earlyConnections={earlyConnections}
        joinMode={joinMode}
        isParticipantsOpen={isParticipantsOpen}
        setIsParticipantsOpen={setIsParticipantsOpen}
        pendingUsers={pendingUsers}
        chatMessages={shownChatMessages}
        chatInput={chatInput}
        setChatInput={setChatInput}
        sendChat={sendChat}
        askAssistant={askAssistant}
        confirmAiUse={confirmAiUse}
        liveNotesNotice={
          liveNotesNotice.isShown ? (
            <InCallNoticeCard
              icon={NotebookText}
              title={liveNotesNoticeText(liveNotesNotice.companies)}
              choices={[
                { label: "OK", onSelect: liveNotesNotice.accept },
                { label: "Leave", onSelect: leaveRoom },
              ]}
            />
          ) : null
        }
        voiceAssistantNotice={
          voiceAssistantNotice.isShown && !isWebinarAttendee ? (
            <InCallNoticeCard
              icon={AudioLines}
              title={voiceAssistantNoticeText}
              choices={[
                { label: "OK", onSelect: voiceAssistantNotice.accept },
                { label: "Leave", onSelect: leaveRoom },
              ]}
            />
          ) : null
        }
        sendChatGif={sendChatGif}
        sendChatImage={sendChatImage}
        chatOverlayMessages={shownChatOverlayMessages}
        setChatOverlayMessages={setChatOverlayMessages}
        replyTarget={replyTarget}
        onReplyToMessage={startReply}
        onToggleMessageReaction={
          isWebinarAttendee ? undefined : toggleMessageReaction
        }
        onCancelReply={cancelReply}
        activeTtsMessageId={activeTtsMessageId}
        onReplayTtsMessage={handleReplayTtsMessage}
        onStopTts={stopTts}
        hasClonedTtsVoice={clonedVoice !== null && mayUseOwnVoice(clonedVoice)}
        assistantApiKeyPrompt={assistantApiKeyPrompt}
        onSubmitAssistantApiKey={submitAssistantApiKey}
        onCancelAssistantApiKey={cancelAssistantApiKeyPrompt}
        onAssistantToolApproval={resolveAssistantToolApproval}
        socket={refs.socketRef.current}
        setPendingUsers={setPendingUsers}
        resolveDisplayName={resolveDisplayName}
        reactionStore={reactionStore}
        onUserChange={(user) => setCurrentUser(user ?? undefined)}
        onIsAdminChange={setCurrentIsAdmin}
        onPendingUserStale={(userId) => {
          setPendingUsers((prev) => {
            const next = new Map(prev);
            next.delete(userId);
            return next;
          });
        }}
        isRoomLocked={isRoomLocked}
        isTtsDisabled={isTtsDisabled}
        isDmEnabled={isDmEnabled}
        areImageAttachmentsEnabled={areImageAttachmentsEnabled}
        isReactionsDisabled={isReactionsDisabled}
        isParticipantUnmuteAllowed={isParticipantUnmuteAllowed}
        onToggleParticipantUnmuteAllowed={() => {
          if (canModerateMeeting) {
            void socket.setParticipantMediaPermissions({
              unmuteAllowed: !isParticipantUnmuteAllowed,
            });
          }
        }}
        isParticipantVideoAllowed={isParticipantVideoAllowed}
        onToggleParticipantVideoAllowed={() => {
          if (canModerateMeeting) {
            void socket.setParticipantMediaPermissions({
              videoAllowed: !isParticipantVideoAllowed,
            });
          }
        }}
        onToggleLock={() => {
          if (canModerateMeeting) void socket.toggleRoomLock(!isRoomLocked);
        }}
        isNoGuests={isNoGuests}
        onToggleNoGuests={() => {
          if (canModerateMeeting) void socket.toggleNoGuests(!isNoGuests);
        }}
        isChatLocked={isChatLocked}
        onToggleChatLock={() => {
          if (canModerateMeeting) void socket.toggleChatLock(!isChatLocked);
        }}
        browserState={browserState}
        browserLink={browserLink}
        isBrowserLaunching={isBrowserLaunching}
        browserLaunchError={browserLaunchError}
        browserFailedCommand={browserFailedCommand}
        showBrowserControls={showBrowserControls}
        onLaunchBrowser={launchBrowser}
        onNavigateBrowser={navigateBrowser}
        onCloseBrowser={closeBrowser}
        onClearBrowserError={clearBrowserError}
        isBrowserAudioMuted={isBrowserAudioMuted}
        onToggleBrowserAudio={toggleBrowserAudio}
        browserAudioNeedsGesture={browserAudioNeedsGesture}
        browserAudioPlaybackAttemptToken={browserAudioPlaybackAttempt}
        onBrowserAudioAutoplayBlocked={handleBrowserAudioAutoplayBlocked}
        onBrowserAudioPlaybackStarted={handleBrowserAudioPlaybackStarted}
        meetError={meetError}
        mediaError={mediaError}
        setupNotice={setupNotice}
        prejoinInitialMedia={rejoinMedia}
        onPrejoinInitialMediaUsed={consumeRejoinMedia}
        onDismissSetupNotice={() => setSetupNotice(null)}
        isPopoutActive={isPopoutActive}
        isPopoutSupported={isPopoutSupported}
        onOpenPopout={openPopout}
        onClosePopout={closePopout}
        hostUserId={hostUserId}
        hostUserIds={hostUserIds}
        isNetworkOffline={isNetworkOffline}
        serverRestartNotice={serverRestartNotice}
        adminNotice={adminNotice}
        meetingConfig={meetingConfig}
        webinarConfig={webinarConfig}
        webinarRole={webinarRole}
        webinarSpeakerUserId={webinarSpeakerUserId}
        webinarLink={webinarLink}
        webinarTitle={webinarTitle}
        webinarQaEntries={webinarQaEntries}
        webinarQaListFromThisConnection={webinarQaListFromThisConnection}
        onForgetWebinarQaEntries={forgetWebinarQaEntries}
        webinarHandQueue={webinarHandQueue}
        isWebinarHandRaised={isWebinarHandRaised}
        webinarStageInvite={webinarStageInvite}
        onDismissWebinarStageInvite={handleDismissWebinarStageInvite}
        onAcceptWebinarStageInvite={webinarStagePath ? handleAcceptWebinarStageInvite : undefined}
        onSubmitWebinarQuestion={
          isWebinarAttendee ? socket.submitWebinarQuestion : undefined
        }
        onUpvoteWebinarQuestion={
          isWebinarAttendee ? socket.upvoteWebinarQuestion : undefined
        }
        onModerateWebinarQuestion={
          canModerateMeeting ? socket.moderateWebinarQuestion : undefined
        }
        onSetWebinarHandRaised={
          isWebinarAttendee ? socket.setWebinarHandRaisedRemote : undefined
        }
        onPromoteWebinarAttendee={
          canModerateMeeting ? socket.promoteWebinarAttendee : undefined
        }
        onDemoteWebinarParticipant={
          canModerateMeeting ? socket.demoteWebinarParticipant : undefined
        }
        onSetWebinarLink={setWebinarLink}
        onGetMeetingConfig={
          canModerateMeeting ? socket.getMeetingConfig : undefined
        }
        onUpdateMeetingConfig={
          canModerateMeeting ? socket.updateMeetingConfig : undefined
        }
        onGetWebinarConfig={
          canModerateMeeting ? socket.getWebinarConfig : undefined
        }
        onUpdateWebinarConfig={
          canModerateMeeting ? socket.updateWebinarConfig : undefined
        }
        onGenerateWebinarLink={
          canModerateMeeting ? socket.generateWebinarLink : undefined
        }
        onRotateWebinarLink={
          canModerateMeeting ? socket.rotateWebinarLink : undefined
        }
        transcript={transcript}
        isVoiceAgentRunning={voiceAgent.isRunning}
        isVoiceAgentStarting={voiceAgent.isStarting}
        voiceAgentError={
          isVoiceAgentDialogOpen || voiceAgentErrorCode === "invalid-key"
            ? null
            : voiceAgent.error
        }
        onStartVoiceAgent={canModerateMeeting ? handleStartVoiceAgent : undefined}
        onStopVoiceAgent={canModerateMeeting ? handleStopVoiceAgent : undefined}
        onClearVoiceAgentError={voiceAgent.clearError}
      />
      {inviteCodePrompt}
      {voiceAgentKeyPrompt}
    </div>,
  );
}
