"use client";

import { toSafeNextPath } from "../lib/safe-next-path";
import dynamic from "next/dynamic";
import {
  Headphones,
  Loader2,
  ScanFace,
  Video,
  VideoOff,
  Mic,
  MicOff,
  Plus,
  Check,
  Link2,
  Link2Off,
  Info,
  X,
} from "lucide-react";
import { memo, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { Dispatch, MouseEvent, SetStateAction } from "react";
import { UNNAMED_PARTICIPANT } from "@conclave/meeting-core/public-name";
import { Avatar } from "@conclave/ui-tokens/web";
import { signOut, useSession } from "@/lib/auth-client";
import { getMeetingLinkOrigins } from "@/lib/site-url";
import { buildMeetingPath, buildMeetingUrl, type RoomDestination } from "@/lib/meeting-links";
import { resolveMeetingClientId } from "@/lib/sfu-client-id";
import type { OwnSeats } from "@conclave/meeting-core/own-seats";
import type { RoomInfo } from "@/lib/sfu-types";
import type {
  JoinMode,
  MeetError,
  PrejoinMediaHandoff,
} from "../lib/types";
import {
  buildCameraVideoConstraints,
  DEFAULT_AUDIO_CONSTRAINTS,
} from "../lib/constants";
import {
  PASTED_INPUT,
  applyFieldEdit,
  inputEditRange,
  normalizeCodeField,
  parseCodeFieldPaste,
  isCameraAccessBlocked,
  planFieldEdit,
  sanitizeInstitutionDisplayName,
  trackFieldHistory,
} from "../lib/utils";
import type { EarlyConnections } from "../lib/early-connection";
import { useJoinIntent } from "../hooks/useJoinIntent";
import { markMeetingCreatedHere } from "../lib/new-meeting";
import {
  ENTRY_WORDS,
  OWN_SEATS,
  SLOW_JOIN_MS,
  isInCallElsewhere,
  joinCardAnnouncement,
  joinCardWords,
  meetingOwnsMedia,
  withViewerInCall,
  type EntryAction,
  type JoinAction,
  type JoinCardPhase,
} from "../lib/join-card";
import { ENDED_MESSAGE, type SetupNotice } from "../lib/setup-notice";
import {
  CARD_FIELD,
  CARD_GHOST,
  CARD_JOIN_BAR,
  CARD_JOIN_INLINE,
  CARD_PREVIEW,
  CARD_PRIMARY,
  CardHeading,
  WideCard,
} from "./CardFrame";
import { AccountRow, GuestRows } from "./JoinCardWho";
import RoomPresenceBadge from "./RoomPresenceBadge";
import BlockedMediaDialog from "./BlockedMediaDialog";
import DeviceSelect from "./DeviceSelect";
import { useInputDevices } from "../hooks/useInputDevices";
import { useMediaPermissionState } from "../hooks/useMediaPermissionState";
import {
  blockedDevicesNowGranted,
  isCaptureBlocked,
  isCaptureRefused,
  type BlockedDevice,
} from "../lib/blocked-media";
import { useMirrorMyVideo } from "../hooks/useMirrorMyVideo";
import { isSelfViewMirrored } from "../lib/mirror-my-video";
import { useClipboardCopy } from "../hooks/useClipboardCopy";
import { useCodeField } from "../hooks/useCodeField";
import { applyRejoinMedia, clearRejoinIntent, saveRejoinIntent, type RejoinMedia } from "../lib/rejoin-intent";
import { useRejoinMediaRestore } from "../hooks/useRejoinMediaRestore";
import {
  useBandwidthHeavyPreloadDeferred,
} from "../hooks/useBandwidthHeavyPreloadDeferred";
import {
  countActiveVideoEffects,
  type VideoEffectsState,
} from "../lib/video-effects";
import { getBrowserNetworkSnapshot } from "../lib/network-information";
import {
  getUserMediaWithTimeout,
  MEDIA_CAPTURE_PERMISSION_TIMEOUT_MS,
  MEDIA_CAPTURE_RECOVERY_TIMEOUT_MS,
} from "../lib/media-capture-timeout";
import { onCapturesReleased, onCapturesReturned } from "../lib/media-captures";
import { captureOrDefault } from "../lib/picked-device";
import { prewarmVideoEffectsAssetsDeferred } from "../lib/video-effects-lazy";
import type { VideoEffectsBridgeState } from "./VideoEffectsBridge";
import {
  getCameraBaseVideoQuality,
  readStoredMediaQualitySettings,
  resolveCameraPublishSettings,
  resolveEffectiveCameraPublishSettings,
} from "../lib/media-quality-settings";

const normalizeGuestName = (value: string): string =>
  value.trim().replace(/\s+/g, " ");
const GUEST_USER_STORAGE_KEY = "conclave:guest-user";

const VideoEffectsPanel = dynamic(() => import("./VideoEffectsPanel"), {
  ssr: false,
});
const VideoEffectsBridge = dynamic(() => import("./VideoEffectsBridge"), {
  ssr: false,
});

const VIDEO_EFFECTS_OFF_STATE: VideoEffectsBridgeState = {
  effectiveStream: null,
  processedTrackVersion: 0,
  processedTrackReady: false,
  status: "off",
  error: null,
  debugStats: null,
};

const getPrejoinVideoConstraints = (effectsActive = false) => {
  const snapshot = getBrowserNetworkSnapshot();
  const mediaQualitySettings = readStoredMediaQualitySettings();
  const profile = snapshot.emergency
    ? "emergency"
    : snapshot.startupQuality === "poor"
    ? "poor"
    : snapshot.startupQuality === "fair"
    ? "fair"
    : "good";
  return buildCameraVideoConstraints(
    getCameraBaseVideoQuality(mediaQualitySettings.camera),
    profile,
    undefined,
    resolveEffectiveCameraPublishSettings(
      mediaQualitySettings.camera,
      effectsActive,
    ),
  );
};

const applyPrejoinCameraContentHint = (
  track: MediaStreamTrack | null | undefined,
) => {
  if (!track || !("contentHint" in track)) return;
  const settings = readStoredMediaQualitySettings();
  track.contentHint = resolveCameraPublishSettings(settings.camera).contentHint;
};

const createGuestId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `guest-${crypto.randomUUID()}`;
  }
  return `guest-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const buildGuestUser = (
  name: string,
  existingUser?: { id?: string; email?: string | null }
) => {
  const existingGuestId =
    typeof existingUser?.id === "string" && existingUser.id.startsWith("guest-")
      ? existingUser.id
      : undefined;
  const existingEmail =
    typeof existingUser?.email === "string" ? existingUser.email.trim() : "";
  const id = existingGuestId || createGuestId();
  const email = existingEmail || `${id}@guest.conclave`;
  return { id, email, name };
};

type PrejoinMediaKind = "audio" | "video";
type PrejoinCapture = { source: "choice" | "restore" | "permissions" | "names"; borrowed?: MediaStream };
const stopBorrowed = (capture: PrejoinCapture | undefined) =>
  capture?.borrowed?.getTracks().forEach((track) => track.stop());
type BlockedRequest = { device: BlockedDevice; asked: "capture" | "names" };
type PrejoinCaptureSlots = Partial<Record<PrejoinMediaKind, PrejoinCapture>>;
const DEVICE_NAMES_WAIT_MS = 1000;
const PREJOIN_MEDIA_KINDS: readonly PrejoinMediaKind[] = ["audio", "video"];

export type MeetingMedia = {
  stream: MediaStream | null;
  effects: VideoEffectsBridgeState | null;
  isMicOn: boolean;
  isCameraOn: boolean;
  toggleMic: () => void;
  toggleCamera: () => void;
  setAudioOnly: (enabled: boolean) => void;
};

interface JoinScreenProps {
  roomId: string;
  onRoomIdChange: (id: string) => void;
  onJoinRoom: (roomId: string, ownSeats: OwnSeats) => void;
  phase: JoinCardPhase;
  meetingMedia: MeetingMedia;
  onCancelEntry: () => void;
  onDismissEntry: () => void;
  onInviteCode: (inviteCode: string) => void;
  user?: {
    id?: string;
    email?: string | null;
    name?: string | null;
  };
  userEmail: string;
  isAdmin: boolean;
  enableRoomRouting: boolean;
  forceJoinOnly: boolean;
  clientId?: string;
  showPermissionHint: boolean;
  rooms: RoomInfo[];
  onRefreshRooms: (id?: string) => void;
  displayNameInput: string;
  onDisplayNameInputChange: (value: string) => void;
  onUserChange: (user: { id: string; email: string; name: string } | null) => void;
  onIsAdminChange: (isAdmin: boolean) => void;
  mediaError?: MeetError | null;
  setupNotice?: SetupNotice | null;
  onDismissSetupNotice?: () => void;
  initialMedia?: RejoinMedia | null;
  isRejoinPending?: boolean;
  onInitialMediaUsed?: () => void;
  videoEffects: VideoEffectsState;
  onVideoEffectsChange: Dispatch<SetStateAction<VideoEffectsState>>;
  onPrejoinMediaCommit?: (handoff: PrejoinMediaHandoff) => void;
  selectedAudioInputDeviceId?: string;
  selectedVideoInputDeviceId?: string;
  onAudioInputDeviceChange?: (deviceId: string) => void;
  onVideoInputDeviceChange?: (deviceId: string) => void;
  onEnterStart?: (action: EntryAction) => void;
  earlyConnections: EarlyConnections;
  joinMode: JoinMode;
}

const QUIET_ACTION =
  "shrink-0 text-[13px] font-medium leading-[27px] text-[#fafafa]/70 transition-colors hover:text-[#fafafa]";
const CODE_ROW_ACTION =
  "ml-auto shrink-0 text-[11.5px] font-semibold leading-none text-[#fafafa]/80 underline decoration-[#fafafa]/30 underline-offset-2 transition-colors hover:text-[#fafafa] disabled:opacity-50";
const ERROR_LABEL = "text-[#ff8a78]";
const DEBUG_VIDEO_EFFECTS_STORAGE_KEY = "conclave:debug-video-effects";
type MainButton = {
  label: string;
  isBusy?: boolean;
  isOutline?: boolean;
  isNew?: boolean;
  isDisabled?: boolean;
  onPress?: (event: MouseEvent) => void;
  handlers?: ReturnType<ReturnType<typeof useJoinIntent>["handlersFor"]>;
};

const useSameCamera = (stream: MediaStream | null): MediaStream | null => {
  const [held, setHeld] = useState(stream);
  const camera = stream?.getVideoTracks()[0];
  const isSame = held === stream || Boolean(camera && camera === held?.getVideoTracks()[0]);
  if (isSame) return held;
  setHeld(stream);
  return stream;
};

const BLOCKED_DEVICE_ORDER: readonly BlockedDevice[] = ["camera", "microphone"];
const BLOCKED_DEVICE_OF: Record<PrejoinMediaKind, BlockedDevice> = {
  audio: "microphone",
  video: "camera",
};

const getSignInHref = (): string => {
  if (typeof window === "undefined") return "/sign-in";
  const next = `${window.location.pathname}${window.location.search}`;
  return `/sign-in?next=${encodeURIComponent(next || "/")}`;
};

const isJoinMediaDebugEnabled = () => {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(DEBUG_VIDEO_EFFECTS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
};

const getJoinTrackDebugSnapshot = (track: MediaStreamTrack | null) => {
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

const getJoinStreamDebugSnapshot = (stream: MediaStream | null) => {
  if (!stream) return null;
  return {
    id: stream.id,
    active: stream.active,
    audioTracks: stream.getAudioTracks().map(getJoinTrackDebugSnapshot),
    videoTracks: stream.getVideoTracks().map(getJoinTrackDebugSnapshot),
  };
};

const logJoinMedia = (event: string, payload?: unknown) => {
  if (!isJoinMediaDebugEnabled()) return;
  if (payload === undefined) {
    console.debug(`[JoinScreen media] ${event}`);
    return;
  }
  console.debug(`[JoinScreen media] ${event}`, payload);
};

const warnJoinMedia = (event: string, payload?: unknown) => {
  if (!isJoinMediaDebugEnabled()) return;
  if (payload === undefined) {
    console.warn(`[JoinScreen media] ${event}`);
    return;
  }
  console.warn(`[JoinScreen media] ${event}`, payload);
};

function JoinScreen({
  roomId,
  onRoomIdChange,
  onJoinRoom,
  phase: entryPhase,
  meetingMedia,
  onCancelEntry,
  onDismissEntry,
  onInviteCode,
  isAdmin,
  user,
  userEmail,
  enableRoomRouting,
  forceJoinOnly,
  clientId,
  showPermissionHint,
  rooms,
  onRefreshRooms,
  displayNameInput,
  onDisplayNameInputChange,
  onUserChange,
  onIsAdminChange,
  mediaError,
  setupNotice,
  onDismissSetupNotice,
  initialMedia,
  isRejoinPending = false,
  onInitialMediaUsed,
  videoEffects,
  onVideoEffectsChange,
  onPrejoinMediaCommit,
  selectedAudioInputDeviceId,
  selectedVideoInputDeviceId,
  onAudioInputDeviceChange,
  onVideoInputDeviceChange,
  onEnterStart,
  earlyConnections,
  joinMode,
}: JoinScreenProps) {
  const pageClientId = resolveMeetingClientId(clientId);
  const codeField = useCodeField(roomId, getMeetingLinkOrigins(), pageClientId, enableRoomRouting || forceJoinOnly);
  const isRoutedRoom = forceJoinOnly;
  const nameInputId = useId();
  const codeInputId = useId();
  const codeProblemId = useId();
  const noLinkReasonId = useId();
  const inviteCodeInputId = useId();
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const [inviteCode, setInviteCode] = useState("");
  const { lookup: presenceTarget, settledLookup } = codeField;
  const matchedRoom = presenceTarget
    ? rooms.find((room) => room.id.toLowerCase() === presenceTarget.toLowerCase())
    : undefined;
  const phase = withViewerInCall(entryPhase, matchedRoom?.viewerIsHere === true);
  const isEntering = meetingOwnsMedia(phase);
  const isJoining = phase.kind === "joining";
  const waitingFor = phase.kind === "waiting" ? phase.waitingFor : null;
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isJoining) return;
    const timer = setTimeout(() => setIsSlow(true), SLOW_JOIN_MS);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isJoining]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const processedPreviewTrackRef = useRef<MediaStreamTrack | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const captureSlotsRef = useRef<PrejoinCaptureSlots>({});
  const hadCarriedMediaRef = useRef(false);
  const [ownStream, setOwnStream] = useState<MediaStream | null>(null);
  const [isOwnCameraOn, setIsOwnCameraOn] = useState(false);
  const [isAudioOnly, setIsAudioOnly] = useState(false);
  const audioOnlyRef = useRef(false);
  const [isOwnMicOn, setIsOwnMicOn] = useState(false);
  const [rejoin, setRejoin] = useState<"off" | "openingDevices" | "ready">("off");
  const liveStream = isEntering ? meetingMedia.stream : ownStream;
  const localStream = useSameCamera(liveStream);
  const isMicOn = isEntering ? meetingMedia.isMicOn : isOwnMicOn;
  const isCameraOn = isEntering ? meetingMedia.isCameraOn : isOwnCameraOn;
  const showsCamera = isCameraOn && Boolean(localStream?.getVideoTracks().length);
  const [isRequestingPermissions, setIsRequestingPermissions] = useState(false);
  const [permissionRequestError, setPermissionRequestError] = useState<
    string | null
  >(null);
  const [isEffectsOpen, setIsEffectsOpen] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [isSigningOut, setIsSigningOut] = useState(false);
  const { microphones, cameras, refreshDevices } = useInputDevices();
  const [lastLiveIds, setLastLiveIds] = useState<Partial<Record<PrejoinMediaKind, string>>>({});
  const [pending, setPending] = useState<{ action: EntryAction; destination: RoomDestination } | null>(null);

  const { data: session } = useSession();
  const isSignedInUser = Boolean(
    (session?.user || user) && !user?.id?.startsWith("guest-")
  );
  const hasIdentity = Boolean(user?.id);
  const lastAppliedSessionUserIdRef = useRef<string | null>(null);
  const nameInputValue = guestName || displayNameInput;
  const liveDisplayName = normalizeGuestName(nameInputValue);

  const previewName =
    liveDisplayName ||
    normalizeGuestName(user?.name || "") ||
    (userEmail ? userEmail.split("@")[0] : "") ||
    "You";
  const accountEmail = user?.email?.trim() ?? "";
  const accountDetail =
    accountEmail && accountEmail.toLowerCase() !== previewName.toLowerCase()
      ? accountEmail
      : null;
  const activeVideoEffectsCount = countActiveVideoEffects(videoEffects);
  const shouldDeferPreviewVideoEffectsPreload =
    useBandwidthHeavyPreloadDeferred();
  const shouldRunPreviewVideoEffects = activeVideoEffectsCount > 0;
  const [ownEffects, setOwnEffects] =
    useState<VideoEffectsBridgeState>(VIDEO_EFFECTS_OFF_STATE);
  const [handBacks, setHandBacks] = useState(0);
  const [tookOverEffects, setTookOverEffects] = useState(false);
  const meetingRunsEffects =
    isEntering && (tookOverEffects || meetingMedia.effects?.processedTrackReady === true);
  if (meetingRunsEffects !== tookOverEffects) setTookOverEffects(meetingRunsEffects);
  const videoEffectsBridgeState = meetingRunsEffects
    ? (meetingMedia.effects ?? VIDEO_EFFECTS_OFF_STATE)
    : ownEffects;
  const processedPreviewStream = shouldRunPreviewVideoEffects
    ? videoEffectsBridgeState.effectiveStream
    : null;
  const videoEffectsStatus = shouldRunPreviewVideoEffects
    ? videoEffectsBridgeState.status
    : "off";
  const videoEffectsError = shouldRunPreviewVideoEffects
    ? videoEffectsBridgeState.error
    : null;
  const videoEffectsDebugStats = shouldRunPreviewVideoEffects
    ? videoEffectsBridgeState.debugStats
    : null;
  const previewStream = processedPreviewStream ?? localStream;
  const mirrorLocalPreview = isSelfViewMirrored(useMirrorMyVideo(), localStream);
  const cameraPermissionState = useMediaPermissionState("camera");
  const microphonePermissionState = useMediaPermissionState("microphone");
  const [blockedRequests, setBlockedRequests] = useState<BlockedRequest[]>([]);
  const blockedDevices = blockedRequests.map(({ device }) => device);
  const [isRetryingBlocked, setIsRetryingBlocked] = useState(false);
  const blockedRetryRef = useRef<AbortController | null>(null);
  const refusedKindsRef = useRef(new Set<PrejoinMediaKind>());
  const markDeviceAvailable = (kind: PrejoinMediaKind) => {
    const device = BLOCKED_DEVICE_OF[kind];
    refusedKindsRef.current.delete(kind);
    setBlockedRequests((current) =>
      current.some((request) => request.device === device)
        ? current.filter((request) => request.device !== device)
        : current,
    );
  };
  const reportCaptureFailure = (
    kind: PrejoinMediaKind,
    error: unknown,
    asked: BlockedRequest["asked"] = "capture",
  ) => {
    const device = BLOCKED_DEVICE_OF[kind];
    const wasRefusedBefore = refusedKindsRef.current.has(kind);
    if (isCaptureRefused(error)) refusedKindsRef.current.add(kind);
    void isCaptureBlocked(device, error, wasRefusedBefore).then((blocked) => {
      if (!blocked || captureSlotsRef.current[kind]) return;
      if (asked === "capture" && kind === "video" && audioOnlyRef.current) return;
      const isLive = localStreamRef.current
        ?.getTracks()
        .some((track) => track.kind === kind && track.readyState === "live");
      if (isLive) return;
      setBlockedRequests((current) =>
        BLOCKED_DEVICE_ORDER.flatMap((candidate) =>
          candidate === device
            ? [{ device, asked }]
            : current.filter((request) => request.device === candidate),
        ),
      );
    });
  };
  const hasLivePreviewCamera = Boolean(
    localStream
      ?.getVideoTracks()
      .some((track) => track.readyState === "live" && track.enabled),
  );
  const isCameraPermissionBlocked = isCameraAccessBlocked({
    hasLiveCamera: hasLivePreviewCamera,
    permissionState: cameraPermissionState,
    mediaError,
  });
  const shouldShowPermissionCta = !isCameraOn && isCameraPermissionBlocked;
  const tightAudioChip = shouldShowPermissionCta && isAudioOnly;
  const prewarmLiveCameraEffects = (reason: string) => {
    if (activeVideoEffectsCount <= 0 && !isEffectsOpen) return;
    if (shouldDeferPreviewVideoEffectsPreload) return;
    void prewarmVideoEffectsAssetsDeferred({
      segmentation: true,
      face: true,
      reason,
    });
  };
  const openEffectsPanel = () => {
    if (isCameraPermissionBlocked) return;
    setIsEffectsOpen(true);
  };

  const setCaptureSlots = (next: PrejoinCaptureSlots) => {
    for (const kind of PREJOIN_MEDIA_KINDS) {
      const owner = captureSlotsRef.current[kind];
      if (owner !== next[kind]) stopBorrowed(owner);
    }
    captureSlotsRef.current = next;
    setIsRequestingPermissions(
      PREJOIN_MEDIA_KINDS.some((kind) => next[kind]?.source === "permissions"),
    );
  };

  const cancelCaptures = (
    matches: (owner: PrejoinCapture, kind: PrejoinMediaKind) => boolean,
  ) => {
    const next = { ...captureSlotsRef.current };
    let changed = false;
    for (const kind of PREJOIN_MEDIA_KINDS) {
      const owner = next[kind];
      if (!owner || !matches(owner, kind)) continue;
      delete next[kind];
      changed = true;
    }
    if (changed) setCaptureSlots(next);
  };

  const beginCapture = (
    source: PrejoinCapture["source"],
    kinds: readonly PrejoinMediaKind[],
  ) => {
    const owner: PrejoinCapture = { source };
    const next = { ...captureSlotsRef.current };
    for (const kind of kinds) next[kind] = owner;
    setCaptureSlots(next);
    const currentKinds = () => kinds.filter((kind) => captureSlotsRef.current[kind] === owner);
    return {
      currentKinds,
      borrow: (stream: MediaStream) => {
        owner.borrowed = stream;
        if (currentKinds().length === 0) stopBorrowed(owner);
      },
      release: () => cancelCaptures((candidate) => candidate === owner),
    };
  };

  const replacePreviewTracks = (
    kinds: readonly PrejoinMediaKind[],
    tracks: readonly MediaStreamTrack[],
  ) => {
    const accepted = tracks.filter((track) => {
      if (
        (track.kind === "audio" || track.kind === "video") &&
        kinds.includes(track.kind) &&
        track.readyState === "live"
      ) {
        if (track.kind === "video") applyPrejoinCameraContentHint(track);
        return true;
      }
      track.stop();
      return false;
    });
    if (kinds.length === 0) return;

    const preserved = (localStreamRef.current?.getTracks() ?? []).filter((track) => {
      if (
        (track.kind === "audio" || track.kind === "video") &&
        kinds.includes(track.kind)
      ) {
        if (!accepted.includes(track)) track.stop();
        return false;
      }
      return track.readyState === "live";
    });
    const nextTracks = [...preserved, ...accepted];
    const stream = nextTracks.length ? new MediaStream(nextTracks) : null;
    localStreamRef.current = stream;
    setOwnStream(stream);
    setIsOwnMicOn(nextTracks.some((track) => track.kind === "audio"));
    setIsOwnCameraOn(nextTracks.some((track) => track.kind === "video"));
    if (accepted.some((track) => track.kind === "video")) {
      prewarmLiveCameraEffects("prejoin-camera-live");
    }
  };

  const dropReleasedPreview = useEffectEvent(() => {
    blockedRetryRef.current?.abort();
    cancelCaptures(() => true);
    replacePreviewTracks(PREJOIN_MEDIA_KINDS, []);
  });
  useEffect(() => onCapturesReleased(() => dropReleasedPreview()), []);
  const takeBackPreview = useEffectEvent((tracks: MediaStreamTrack[]) => {
    setHandBacks((count) => count + 1);
    replacePreviewTracks(PREJOIN_MEDIA_KINDS, tracks);
  });
  useEffect(() => onCapturesReturned((tracks) => takeBackPreview(tracks)), []);

  const markUserMediaChoice = () => {
    setRejoin("off");
    onInitialMediaUsed?.();
    cancelRejoinRestore();
    cancelCaptures((owner) => owner.source === "restore");
  };

  const pickedDeviceId = (kind: PrejoinMediaKind) =>
    kind === "audio" ? selectedAudioInputDeviceId : selectedVideoInputDeviceId;
  const recordPick = (kind: PrejoinMediaKind, deviceId: string) =>
    (kind === "audio" ? onAudioInputDeviceChange : onVideoInputDeviceChange)?.(deviceId);
  const previewConstraints = (
    kind: PrejoinMediaKind,
    deviceId = pickedDeviceId(kind),
  ): MediaTrackConstraints => ({
    ...(kind === "audio"
      ? DEFAULT_AUDIO_CONSTRAINTS
      : getPrejoinVideoConstraints(shouldRunPreviewVideoEffects)),
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  });

  const requestMicrophoneAndCamera = async () => {
    if (isEntering) {
      if (!isMicOn) meetingMedia.toggleMic();
      if (!isCameraOn && !audioOnlyRef.current) meetingMedia.toggleCamera();
      return;
    }
    markUserMediaChoice();
    const wantsVideo = !audioOnlyRef.current;
    const request = beginCapture("permissions", wantsVideo ? PREJOIN_MEDIA_KINDS : ["audio"]);
    const permissionCapture = (constraints: MediaStreamConstraints, label: string) =>
      getUserMediaWithTimeout(constraints, {
        label,
        timeoutMs: MEDIA_CAPTURE_PERMISSION_TIMEOUT_MS,
      });

    setPermissionRequestError(null);
    try {
      const stream = await permissionCapture(
        { audio: previewConstraints("audio"), video: wantsVideo && previewConstraints("video") },
        "prejoin microphone and camera permission request",
      );
      const grantedKinds = request.currentKinds();
      replacePreviewTracks(grantedKinds, stream.getTracks());
      for (const kind of grantedKinds) markDeviceAvailable(kind);
    } catch (err) {
      const retryKinds = request.currentKinds();
      if (retryKinds.length === 0) return;
      warnJoinMedia("get_user_media_full_failed", {
        error: err instanceof Error ? { name: err.name, message: err.message } : err,
      });
      const results = await Promise.allSettled(retryKinds.map((kind) =>
        captureOrDefault(
          { [kind]: previewConstraints(kind) },
          (constraints) => permissionCapture(constraints, `prejoin ${kind} fallback permission request`),
          () => request.currentKinds().includes(kind),
        ),
      ));
      const tracks = results.flatMap((result) =>
        result.status === "fulfilled" ? result.value.stream.getTracks() : [],
      );
      const currentKinds = request.currentKinds();
      replacePreviewTracks(currentKinds, tracks);
      results.forEach((result, index) => {
        const kind = retryKinds[index];
        if (!currentKinds.includes(kind)) return;
        if (result.status === "fulfilled") {
          markDeviceAvailable(kind);
          if (result.value.replacement) recordPick(kind, result.value.replacement.deviceId);
        } else reportCaptureFailure(kind, result.reason);
      });
      if (currentKinds.length === 0) return;
      const missing = currentKinds.filter(
        (kind) => !localStreamRef.current?.getTracks().some((track) => track.kind === kind),
      );
      setPermissionRequestError(
        missing.length === 2 ? "Permission needed"
          : missing[0] === "audio" ? "Microphone unavailable"
          : missing[0] === "video" ? "Camera unavailable"
          : null,
      );
    } finally {
      request.release();
    }
  };

  const [nextParam, setNextParam] = useState<string | null>(null);
  const hasPushedNextRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const candidate = toSafeNextPath(
      new URLSearchParams(window.location.search).get("next"),
    );
    if (!candidate) return;
    setNextParam(candidate);
  }, []);
  useEffect(() => {
    if (!nextParam || !session?.user || hasPushedNextRef.current) return;
    hasPushedNextRef.current = true;
    window.location.href = nextParam;
  }, [nextParam, session]);

  useEffect(() => {
    if (!session?.user) {
      lastAppliedSessionUserIdRef.current = null;
      return;
    }
    const isGuestIdentity = Boolean(user?.id?.startsWith("guest-"));
    if (
      (!user || isGuestIdentity) &&
      lastAppliedSessionUserIdRef.current !== session.user.id
    ) {
      onUserChange({
        id: session.user.id,
        email: session.user.email || "",
        name: sanitizeInstitutionDisplayName(
          session.user.name || UNNAMED_PARTICIPANT,
          session.user.email || ""
        ),
      });
      lastAppliedSessionUserIdRef.current = session.user.id;
    } else if (user && !isGuestIdentity && !lastAppliedSessionUserIdRef.current) {
      lastAppliedSessionUserIdRef.current = session.user.id;
    }
  }, [session, user, onUserChange]);

  useEffect(() => {
    if (!user?.id?.startsWith("guest-") || guestName.trim().length > 0) return;
    const nextName = normalizeGuestName(user.name || "");
    if (!nextName) return;
    setGuestName(nextName);
    onDisplayNameInputChange(nextName);
  }, [guestName, onDisplayNameInputChange, user]);

  useEffect(() => {
    logJoinMedia("local_stream_changed", {
      localStream: getJoinStreamDebugSnapshot(localStream),
      isCameraOn,
      isMicOn,
    });
  }, [isCameraOn, isMicOn, localStream]);
  useEffect(() => {
    if (!videoRef.current) return;
    if (previewStream) {
      logJoinMedia("preview_stream_attach", {
        previewStream: getJoinStreamDebugSnapshot(previewStream),
        localStream: getJoinStreamDebugSnapshot(localStream),
        processedTrack: getJoinTrackDebugSnapshot(processedPreviewTrackRef.current),
      });
      videoRef.current.srcObject = previewStream;
      videoRef.current.play().catch((err: unknown) => {
        warnJoinMedia("preview_video_play_failed", {
          error:
            err instanceof Error
              ? { name: err.name, message: err.message, stack: err.stack }
              : err,
          previewStream: getJoinStreamDebugSnapshot(previewStream),
        });
      });
    } else if (videoRef.current.srcObject) {
      logJoinMedia("preview_stream_clear");
      videoRef.current.srcObject = null;
    }
  }, [localStream, previewStream]);
  useEffect(() => {
    return () => {
      blockedRetryRef.current?.abort();
      blockedRetryRef.current = null;
      PREJOIN_MEDIA_KINDS.forEach((kind) => stopBorrowed(captureSlotsRef.current[kind]));
      captureSlotsRef.current = {};
      logJoinMedia("unmount_stop_local_stream", {
        localStream: getJoinStreamDebugSnapshot(localStreamRef.current),
      });
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const livePreviewTracks = () =>
    (localStreamRef.current?.getTracks() ?? []).filter(
      (track) => track.readyState === "live" &&
        (track.kind !== "video" || !audioOnlyRef.current),
    );

  const previewMedia = (tracks: readonly MediaStreamTrack[]): RejoinMedia => ({
    isMicOn: tracks.some((track) => track.kind === "audio"),
    isCameraOn: tracks.some((track) => track.kind === "video"),
    isAudioOnly: audioOnlyRef.current,
  });

  const commitPrejoinMedia = (skipMutedMicWarmup: boolean) => {
    if (!onPrejoinMediaCommit) return;
    const tracks = livePreviewTracks();
    localStreamRef.current = null;
    setOwnStream(null);
    setIsOwnMicOn(false);
    setIsOwnCameraOn(false);
    const stream = tracks.length > 0 ? new MediaStream(tracks) : null;
    const media = previewMedia(tracks);
    logJoinMedia("commit_prejoin_media", {
      handoffStream: getJoinStreamDebugSnapshot(stream),
      ...media,
    });
    onPrejoinMediaCommit({ stream, ...media, skipMutedMicWarmup });
  };

  const setPreviewAudioOnly = (enabled: boolean) => {
    audioOnlyRef.current = enabled;
    setIsAudioOnly(enabled);
    if (isEntering) meetingMedia.setAudioOnly(enabled);
    if (!enabled) return;
    cancelCaptures((_, kind) => kind === "video");
    replacePreviewTracks(["video"], []);
  };

  const capturePreviewDevice = async (
    kind: PrejoinMediaKind,
    source: "choice" | "restore",
    deviceId?: string,
  ) => {
    if (kind === "video" && audioOnlyRef.current) return;
    const request = beginCapture(source, [kind]);
    const liveTrack = () => livePreviewTracks().find((track) => track.kind === kind);
    const isSwitch = Boolean(liveTrack());
    try {
      const { stream, replacement } = await captureOrDefault(
        { [kind]: previewConstraints(kind, deviceId) },
        (constraints) => getUserMediaWithTimeout(constraints, {
          label: `prejoin ${kind} ${isSwitch ? "device switch" : "toggle"}`,
          timeoutMs: MEDIA_CAPTURE_RECOVERY_TIMEOUT_MS,
        }),
        () => !isSwitch && request.currentKinds().length > 0,
      );
      const tracks = stream.getTracks();
      const currentKinds = request.currentKinds();
      if (!tracks.some((track) => track.kind === kind && track.readyState === "live")) {
        replacePreviewTracks([], tracks);
        return;
      }
      replacePreviewTracks(currentKinds, tracks);
      if (!currentKinds.includes(kind)) return;
      markDeviceAvailable(kind);
      if (replacement) recordPick(kind, replacement.deviceId);
    } catch (err) {
      if (request.currentKinds().length !== 0) {
        const keptId = liveTrack()?.getSettings().deviceId;
        if (keptId) recordPick(kind, keptId);
        warnJoinMedia("get_user_media_preview_failed", {
          kind, deviceId,
          error: err instanceof Error ? { name: err.name, message: err.message } : err,
        });
        if (source === "choice") reportCaptureFailure(kind, err);
      }
    } finally {
      request.release();
    }
  };

  const revealDevices = async (kind: PrejoinMediaKind) => {
    if (captureSlotsRef.current[kind]) return;
    if (kind === "audio" ? isMicOn : isCameraOn) return refreshDevices();
    const request = beginCapture("names", [kind]);
    try {
      request.borrow(await getUserMediaWithTimeout(
        { [kind]: true },
        { label: `prejoin ${kind} device names`, timeoutMs: MEDIA_CAPTURE_PERMISSION_TIMEOUT_MS },
      ));
      await Promise.race([
        refreshDevices(),
        new Promise((resolve) => setTimeout(resolve, DEVICE_NAMES_WAIT_MS)),
      ]);
      if (request.currentKinds().length > 0) markDeviceAvailable(kind);
    } catch (err) {
      if (request.currentKinds().length > 0) reportCaptureFailure(kind, err, "names");
    } finally {
      request.release();
    }
  };

  const togglePreviewDevice = (kind: PrejoinMediaKind, enabled: boolean) => {
    if (isEntering) {
      if (kind === "audio") meetingMedia.toggleMic();
      else meetingMedia.toggleCamera();
      return;
    }
    markUserMediaChoice();
    if (enabled) return capturePreviewDevice(kind, "choice");
    cancelCaptures((_, candidate) => candidate === kind);
    replacePreviewTracks([kind], []);
  };

  const toggleAudioOnly = () => {
    markUserMediaChoice();
    setPreviewAudioOnly(!audioOnlyRef.current);
  };
  const toggleCamera = () => togglePreviewDevice("video", !isCameraOn);
  const toggleMic = () => togglePreviewDevice("audio", !isMicOn);

  useEffect(() => {
    if (!pending || !hasIdentity) return;
    const wantAdmin = pending.action === "new";
    if (Boolean(isAdmin) !== wantAdmin) return;
    const { action, destination } = pending;
    setPending(null);
    const targetPath = buildMeetingPath(destination);
    if (
      enableRoomRouting &&
      !forceJoinOnly &&
      typeof window !== "undefined" &&
      targetPath &&
      `${window.location.pathname}${window.location.search}` !== targetPath
    ) {
      window.history.pushState(null, "", targetPath);
    }
    onRoomIdChange(destination.roomCode);
    onJoinRoom(destination.roomCode, OWN_SEATS[action]);
  }, [pending, hasIdentity, isAdmin, enableRoomRouting, forceJoinOnly, onJoinRoom, onRoomIdChange]);

  const isRenamedGuest = Boolean(
    user?.id?.startsWith("guest-") &&
      liveDisplayName &&
      liveDisplayName !== normalizeGuestName(user.name || ""),
  );
  const joiningAs =
    user && hasIdentity && !isRenamedGuest
      ? user
      : liveDisplayName
        ? { ...user, name: liveDisplayName }
        : null;
  const ensureGuest = (): string | null => {
    if (!joiningAs) return null;
    if (joiningAs === user && user?.id) return user.id;
    const guest = buildGuestUser(liveDisplayName, user);
    onUserChange(guest);
    return guest.id;
  };
  const joinIntent = useJoinIntent({
    earlyConnections,
    joinMode,
    joiningAs,
    joinCode: codeField.lookup,
    isCodeSettled: codeField.settled,
    isKnown: hasIdentity && (isSignedInUser || !isRoutedRoom),
    isBusy: Boolean(pending) || isEntering,
  });

  const cancelRejoinRestore = useRejoinMediaRestore(initialMedia, async (media, signal) => {
    hadCarriedMediaRef.current = true;
    onInitialMediaUsed?.();
    if (signal.aborted) return;
    if (media.joinsAtOnce) setRejoin("openingDevices");
    await applyRejoinMedia(media, {
      canRestore: () => !signal.aborted,
      isAudioOnly: () => audioOnlyRef.current,
      isMicOn: () => previewMedia(livePreviewTracks()).isMicOn,
      isCameraOn: () => previewMedia(livePreviewTracks()).isCameraOn,
      turnOnAudioOnly: () => setPreviewAudioOnly(true),
      turnOnMic: () => capturePreviewDevice("audio", "restore"),
      turnOnCamera: () => capturePreviewDevice("video", "restore"),
    });
    if (!media.joinsAtOnce || signal.aborted) return;
    const opened = previewMedia(livePreviewTracks());
    const isAsBefore =
      opened.isMicOn === media.isMicOn && opened.isCameraOn === media.isCameraOn;
    setRejoin(isAsBefore ? "ready" : "off");
  });
  const settlePreviewForEntry = () => {
    const skipMutedMicWarmup =
      Boolean(initialMedia) ||
      hadCarriedMediaRef.current ||
      PREJOIN_MEDIA_KINDS.some((kind) => captureSlotsRef.current[kind]);
    setRejoin("off");
    cancelRejoinRestore();
    blockedRetryRef.current?.abort();
    cancelCaptures(() => true);
    return skipMutedMicWarmup;
  };
  const startMeeting = () => {
    if (!ensureGuest()) return;
    const skipMutedMicWarmup = settlePreviewForEntry();
    onEnterStart?.("new");
    commitPrejoinMedia(skipMutedMicWarmup);
    onIsAdminChange(true);
    const roomId = joinIntent.takeNewMeetingCode();
    markMeetingCreatedHere(roomId);
    setPending({ action: "new", destination: { roomCode: roomId, clientId: pageClientId } });
  };
  const enterMeeting = (action: JoinAction) => {
    const { destination, onThisPage } = codeField;
    const personId = destination.roomCode ? ensureGuest() : null;
    if (!personId) return;
    if (!onThisPage) {
      const path = buildMeetingPath(destination);
      if (!path) return;
      settlePreviewForEntry();
      saveRejoinIntent(
        { roomId: destination.roomCode, clientId: destination.clientId },
        {
          by: "press",
          personId,
          ...previewMedia(livePreviewTracks()),
          microphoneId: selectedAudioInputDeviceId,
          cameraId: selectedVideoInputDeviceId,
        },
      );
      window.location.assign(path);
      return;
    }
    const skipMutedMicWarmup = settlePreviewForEntry();
    onEnterStart?.(action);
    if (action === "beside") replacePreviewTracks(["audio"], []);
    commitPrejoinMedia(skipMutedMicWarmup);
    onIsAdminChange(false);
    setPending({ action, destination });
  };
  const joinMeeting = () => enterMeeting(phase.kind === "alreadyInCall" ? "switch" : "join");

  const rejoinNow = useEffectEvent(() => enterMeeting("join"));
  const isRejoining =
    isRejoinPending || rejoin === "openingDevices" || (rejoin === "ready" && hasIdentity);
  useEffect(() => {
    if (rejoin === "ready" && hasIdentity) rejoinNow();
  }, [rejoin, hasIdentity]);

  const canRetryBlockedDevices = !pending && !isEntering;
  const retryBlockedDevices = async (
    devices: readonly BlockedDevice[] = blockedDevices,
  ) => {
    if (!canRetryBlockedDevices || blockedRetryRef.current) return;
    const retry = new AbortController();
    blockedRetryRef.current = retry;
    setIsRetryingBlocked(true);
    const askedFor = (device: BlockedDevice, asked: BlockedRequest["asked"]) =>
      devices.includes(device) &&
      blockedRequests.some((request) => request.device === device && request.asked === asked);
    try {
      if (askedFor("microphone", "names")) await revealDevices("audio");
      if (askedFor("microphone", "capture") && !isMicOn) await toggleMic();
      if (retry.signal.aborted) return;
      if (askedFor("camera", "names")) await revealDevices("video");
      if (
        askedFor("camera", "capture") &&
        !audioOnlyRef.current &&
        !livePreviewTracks().some((track) => track.kind === "video")
      ) {
        await togglePreviewDevice("video", true);
      }
    } finally {
      if (blockedRetryRef.current === retry) {
        blockedRetryRef.current = null;
        setIsRetryingBlocked(false);
      }
    }
  };
  const grantedBlockedDevices = blockedDevicesNowGranted(blockedDevices, {
    camera: cameraPermissionState,
    microphone: microphonePermissionState,
  });
  const grantedBlockedKey = grantedBlockedDevices.join(",");
  const autoRetriedRef = useRef<BlockedDevice[]>([]);
  useEffect(() => {
    autoRetriedRef.current = autoRetriedRef.current.filter((device) =>
      grantedBlockedDevices.includes(device),
    );
    if (!canRetryBlockedDevices || isRetryingBlocked) return;
    const due = grantedBlockedDevices.filter(
      (device) => !autoRetriedRef.current.includes(device),
    );
    if (due.length === 0) return;
    autoRetriedRef.current = [...autoRetriedRef.current, ...due];
    void retryBlockedDevices(due);
  }, [canRetryBlockedDevices, grantedBlockedKey, isRetryingBlocked]);

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    clearRejoinIntent();
    markUserMediaChoice();
    const clearGuest = () => {
      if (typeof window !== "undefined")
        window.localStorage.removeItem(GUEST_USER_STORAGE_KEY);
    };
    if (!session?.user) {
      clearGuest();
      onUserChange(null);
      onIsAdminChange(false);
      setGuestName("");
      setIsSigningOut(false);
      return;
    }
    await signOut()
      .then(() => {
        clearGuest();
        onUserChange(null);
        onIsAdminChange(false);
        setGuestName("");
      })
      .catch((error) => console.error("Sign out error:", error));
    setIsSigningOut(false);
  };

  const normalizeCode = normalizeCodeField;
  const shapeCodeEdit = (
    event: { preventDefault(): void },
    input: HTMLInputElement,
    [start, end]: readonly [number, number],
    text: string,
    nativeTyping: boolean,
  ) => {
    const edit = planFieldEdit(input.value, start, end, text, normalizeCode);
    if (nativeTyping && edit.start === start && edit.end === end && edit.text === text) return;
    event.preventDefault();
    applyFieldEdit(input, edit);
  };
  const pasteIntoCode = (
    event: { preventDefault(): void },
    input: HTMLInputElement,
    text: string,
  ) => {
    const paste = parseCodeFieldPaste(text, getMeetingLinkOrigins());
    if (!paste) {
      event.preventDefault();
      return;
    }
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    if (paste.kind === "replace") {
      const keepsTenant = resolveMeetingClientId(paste.clientId) !== pageClientId;
      const replacement = keepsTenant ? text.trim() : paste.code;
      shapeCodeEdit(event, input, [0, input.value.length], replacement, false);
    } else {
      shapeCodeEdit(event, input, [start, end], paste.text, false);
    }
    codeField.settle();
  };
  const shapeTypedCodeEdits = (input: HTMLInputElement | null) => {
    if (!input) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.isComposing) return;
      const text = event.data ?? event.dataTransfer?.getData("text/plain") ?? "";
      if (PASTED_INPUT.has(event.inputType)) {
        pasteIntoCode(event, input, text);
        return;
      }
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      const range = inputEditRange(event.inputType, start, end, input.value);
      if (!range) return;
      const inserts = event.inputType.startsWith("insert");
      shapeCodeEdit(event, input, range, inserts ? text : "", event.inputType === "insertText");
    };
    const settleField = () => {
      if (input.value === normalizeCode(input.value)) return;
      const caret = input.selectionEnd ?? input.value.length;
      applyFieldEdit(input, planFieldEdit(input.value, caret, caret, "", normalizeCode));
    };
    const onInput = (event: Event) => {
      if (!(event instanceof InputEvent) || event.isComposing) return;
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") return;
      settleField();
    };
    input.addEventListener("beforeinput", onBeforeInput);
    input.addEventListener("compositionend", settleField);
    const stopTrackingHistory = trackFieldHistory(input);
    input.addEventListener("input", onInput);
    return () => {
      input.removeEventListener("beforeinput", onBeforeInput);
      input.removeEventListener("compositionend", settleField);
      input.removeEventListener("input", onInput);
      stopTrackingHistory();
    };
  };

  const codeResolution = codeField.resolution;
  const joinCode = codeResolution.code;
  const canJoin = joinCode.length > 0;
  const nameReady = hasIdentity || liveDisplayName.length > 0;
  const canSubmit = canJoin && nameReady && !isEntering;

  useEffect(() => {
    if (!settledLookup && !isAdmin) return;
    const refresh = () => onRefreshRooms(isAdmin ? undefined : settledLookup);
    refresh();
    if (!settledLookup) return;
    const interval = setInterval(refresh, 10_000);
    return () => clearInterval(interval);
  }, [settledLookup, isAdmin, onRefreshRooms]);

  useEffect(() => {
    if (isRoutedRoom) document.getElementById(codeInputId)?.focus({ preventScroll: true });
  }, [codeInputId, isRoutedRoom]);

  useEffect(() => {
    void refreshDevices();
  }, [cameraPermissionState, microphonePermissionState, liveStream, refreshDevices]);

  useEffect(() => {
    for (const track of liveStream?.getTracks() ?? []) {
      const { deviceId } = track.getSettings();
      if (deviceId) setLastLiveIds((ids) => ({ ...ids, [track.kind]: deviceId }));
    }
  }, [liveStream]);

  const pickDevice = (kind: PrejoinMediaKind, deviceId: string) => {
    const pending = captureSlotsRef.current[kind];
    const isTurningOn = Boolean(pending && pending.source !== "names");
    const isOn = kind === "audio" ? isMicOn : isCameraOn;
    markUserMediaChoice();
    recordPick(kind, deviceId);
    if (isEntering) return;
    if (isOn || isTurningOn) void capturePreviewDevice(kind, "choice", deviceId);
  };

  const inviteLink =
    typeof window !== "undefined" && joinCode
      ? buildMeetingUrl(window.location.origin, codeField.destination)
      : "";
  const linkCopy = useClipboardCopy(inviteLink ?? "");
  const previewHint =
    permissionRequestError ?? (showPermissionHint ? "Permission needed" : null);
  const handleNameInputChange = (nextName: string) => {
    setGuestName(nextName);
    onDisplayNameInputChange(nextName);
    joinIntent.nameTyped();
  };

  const showsWhoToWaitFor = !isSignedInUser;
  const words = joinCardWords(phase, { isRoutedRoom, isSlow, showsWhoToWaitFor });
  const announcement = joinCardAnnouncement(phase, { isSlow, showsWhoToWaitFor });
  const asksInviteCode = phase.kind === "inviteCode";
  const isNotFound = phase.kind === "notFound";
  const isElsewhere = isInCallElsewhere(phase);
  const showsRoomLink = !asksInviteCode && !isNotFound;
  const isCodeLocked = isEntering || (isRoutedRoom && !isNotFound);
  const sendInviteCode = () => {
    const code = inviteCode.trim();
    if (code) onInviteCode(code);
    else document.getElementById(inviteCodeInputId)?.focus();
  };
  const cancelEntry = (event: MouseEvent) => {
    if (event.detail < 2) onCancelEntry();
  };
  const startMeetingInstead = () => {
    if (isEntering) onCancelEntry();
    startMeeting();
  };
  const changeCode = (code: string) => {
    if (!isRoutedRoom && phase.kind !== "ready") onDismissEntry();
    codeField.change(code);
  };

  const shownPhaseRef = useRef(phase.kind);
  useEffect(() => {
    if (shownPhaseRef.current === phase.kind) return;
    shownPhaseRef.current = phase.kind;
    if (phase.kind === "inviteCode") {
      document.getElementById(inviteCodeInputId)?.focus();
      return;
    }
    if (phase.kind === "notFound") {
      const field = document.getElementById(codeInputId);
      field?.focus();
      if (field instanceof HTMLInputElement) field.select();
      return;
    }
    const focused = document.activeElement;
    if (!focused || focused === document.body) mainButtonRef.current?.focus({ preventScroll: true });
  }, [codeInputId, inviteCodeInputId, phase.kind]);

  const joinHandlers = joinIntent.handlersFor("join");
  const mainButton = ((): MainButton => {
    switch (phase.kind) {
      case "joining": {
        const { busy } = ENTRY_WORDS[phase.action];
        return {
          label: isSlow && !isRoutedRoom ? `Still ${busy.toLowerCase()}` : busy,
          isBusy: true,
        };
      }
      case "waiting":
        return { label: "Cancel", isOutline: true, onPress: cancelEntry };
      case "declined":
        return { label: "Ask again", isDisabled: !canSubmit, onPress: joinMeeting };
      case "failed": {
        const { action } = phase;
        return {
          label: "Try again",
          isDisabled: action !== "new" && !canSubmit,
          onPress: action === "new" ? startMeeting : () => enterMeeting(action),
        };
      }
      case "inviteCode":
      case "notFound":
      case "alreadyInCall":
      case "ended":
      case "ready":
        if (!isRoutedRoom) {
          return {
            label: "New meeting",
            isNew: true,
            isDisabled: !nameReady,
            onPress: startMeetingInstead,
            handlers: joinIntent.handlersFor("new"),
          };
        }
        if (isRejoining) return { label: ENTRY_WORDS.join.busy, isBusy: true };
        return asksInviteCode
          ? { label: "Join", onPress: sendInviteCode }
          : {
              label: isElsewhere ? "Switch here" : phase.kind === "ended" ? "Try again" : "Join",
              isDisabled: !canSubmit,
              onPress: joinMeeting,
              handlers: joinHandlers,
            };
    }
  })();
  const entryButton = (
    <button
      ref={mainButtonRef}
      type="button"
      onClick={mainButton.onPress}
      {...mainButton.handlers}
      disabled={mainButton.isDisabled}
      aria-disabled={mainButton.isBusy || undefined}
      className={`${mainButton.isOutline ? CARD_GHOST : CARD_PRIMARY} aria-disabled:cursor-default aria-disabled:hover:brightness-100`}
    >
      {mainButton.isBusy ? (
        <Loader2 size={18} aria-hidden="true" className="motion-safe:animate-spin" />
      ) : mainButton.isNew ? (
        <Plus size={18} aria-hidden="true" />
      ) : null}
      {mainButton.label}
    </button>
  );
  const codeLabelOnHome = isRoutedRoom ? null : words.detail;
  const codeLabel = asksInviteCode
    ? phase.wasWrong
      ? "That code isn't right"
      : "Invite code"
    : (codeLabelOnHome ?? (isRoutedRoom ? "Room" : "Join with a code"));
  const isCodeLabelError =
    (asksInviteCode && phase.wasWrong) ||
    (codeLabelOnHome !== null && (isNotFound || phase.kind === "ended" || phase.kind === "failed"));

  return (
    <div className="relative min-h-screen w-full bg-[#0a0a0b] text-[#fafafa] [&_:is(a,button,input,select,textarea)]:scroll-mt-[calc(env(safe-area-inset-top,0px)+5rem)]">
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <WideCard
        agreeBy={isRoutedRoom ? "joining" : "starting or joining"}
        left={
          <div className={CARD_PREVIEW}>
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`absolute inset-0 h-full w-full object-cover ${showsCamera ? "" : "hidden"} ${mirrorLocalPreview ? "scale-x-[-1]" : ""}`}
            />
            <div className="pointer-events-none relative z-10 flex min-h-0 flex-1 flex-col gap-2 p-3 pb-4">
              <div className="@container flex h-8 shrink-0 items-start justify-between gap-2">
                {shouldShowPermissionCta ? (
                  <button
                    type="button"
                    onClick={requestMicrophoneAndCamera}
                    disabled={isRequestingPermissions}
                    className="pointer-events-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#F95F4A] px-3 text-[12.5px] font-medium text-white transition-[background-color,opacity] duration-150 hover:bg-[#e8553f] disabled:cursor-wait disabled:opacity-75"
                  >
                    {isRequestingPermissions ? (
                      <Loader2 size={14} className="shrink-0 animate-spin" />
                    ) : (
                      <Video size={14} className="shrink-0" />
                    )}
                    <span className="whitespace-nowrap">Allow microphone and camera</span>
                  </button>
                ) : null}
                <div className="inline-flex h-8 min-w-0 items-center overflow-hidden rounded-full bg-black/55 px-3 text-[12.5px] font-medium backdrop-blur-sm">
                  <span className={`truncate ${tightAudioChip ? "[@container(width<380px)]:sr-only" : ""}`}>
                    {previewName}
                  </span>
                  {isAudioOnly ? (
                    <span
                      className={`ml-1.5 inline-flex shrink-0 items-center gap-1 border-l border-white/20 pl-1.5 text-white/85 ${
                        tightAudioChip
                          ? "[@container(width<380px)]:ml-0 [@container(width<380px)]:border-l-0 [@container(width<380px)]:pl-0"
                          : ""
                      }`}
                    >
                      <Headphones size={13} aria-hidden="true" className="shrink-0" />
                      <span className={tightAudioChip ? "[@container(width<380px)]:sr-only" : undefined}>
                        Audio only
                      </span>
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="relative min-h-[calc(76px+1.75rem)] flex-1">
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  {setupNotice && setupNotice.kind !== "rejected" ? (
                    <div
                      role="status"
                      className="pointer-events-auto flex max-h-full min-h-0 w-full items-start gap-2 overflow-y-auto rounded-xl border border-white/10 bg-[#18181b] px-3.5 py-3 text-left text-[13px] leading-snug text-[#fafafa]"
                    >
                      <Info
                        size={16}
                        className="mt-0.5 shrink-0 text-[#F95F4A]"
                        aria-hidden="true"
                      />
                      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{setupNotice.message ?? ENDED_MESSAGE}</p>
                      {onDismissSetupNotice ? (
                        <button
                          type="button"
                          onClick={onDismissSetupNotice}
                          aria-label="Dismiss notice"
                          className="-mr-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#fafafa]/55 transition-colors hover:bg-white/[0.08] hover:text-[#fafafa]"
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  ) : !showsCamera ? (
                    <div className="flex flex-col items-center gap-2">
                      <Avatar id={user?.id || previewName} name={previewName} size={76} />
                      <span className="max-w-full truncate text-[13.5px] leading-5 text-[#fafafa]/45">
                        {previewHint ?? "Camera is off"}
                      </span>
                    </div>
                  ) : previewHint ? (
                    <div className="max-w-full truncate rounded-full bg-black/65 px-3 py-1.5 text-center text-[12.5px] font-medium text-white/80 backdrop-blur-sm">
                      {previewHint}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="pointer-events-auto flex shrink-0 items-center justify-center gap-2.5">
                <button
                  onClick={toggleMic}
                  aria-label={isMicOn ? "Turn off microphone" : "Turn on microphone"}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-white transition-colors duration-150 ${
                    isMicOn ? "bg-[#232327] hover:bg-[#2e2e33]" : "bg-[#ea4335] hover:brightness-105"
                  }`}
                >
                  {isMicOn ? <Mic size={18} /> : <MicOff size={18} />}
                </button>
                <button
                  onClick={toggleCamera}
                  disabled={isAudioOnly}
                  aria-label={
                    isAudioOnly
                      ? "Camera is off in audio-only mode"
                      : isCameraOn
                        ? "Turn off camera"
                        : "Turn on camera"
                  }
                  title={isAudioOnly ? "Camera is off in audio-only mode" : undefined}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-white transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${
                    isCameraOn ? "bg-[#232327] hover:bg-[#2e2e33]" : "bg-[#ea4335] hover:brightness-105"
                  }`}
                >
                  {isCameraOn ? <Video size={18} /> : <VideoOff size={18} />}
                </button>
                <button
                  type="button"
                  data-testid="prejoin-backgrounds-effects"
                  onClick={openEffectsPanel}
                  onFocus={() => prewarmLiveCameraEffects("prejoin-effects-button")}
                  onPointerEnter={() =>
                    prewarmLiveCameraEffects("prejoin-effects-button")
                  }
                  onTouchStart={() =>
                    prewarmLiveCameraEffects("prejoin-effects-button")
                  }
                  disabled={isCameraPermissionBlocked}
                  aria-label={
                    isCameraPermissionBlocked
                      ? "Backgrounds and effects: Permission needed"
                      : "Backgrounds and effects"
                  }
                  title={
                    isCameraPermissionBlocked
                      ? "Permission needed"
                      : "Backgrounds and effects"
                  }
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-white transition-colors duration-150 hover:bg-[#2e2e33] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[#232327] ${
                    activeVideoEffectsCount > 0
                      ? "bg-[#F95F4A] hover:bg-[#ff6d5a]"
                      : "bg-[#232327]"
                  }`}
                >
                  <ScanFace size={18} />
                </button>
                <button
                  type="button"
                  data-testid="prejoin-audio-only"
                  onClick={toggleAudioOnly}
                  aria-pressed={isAudioOnly}
                  aria-label="Audio only: join without video"
                  title="Audio only: join without video"
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-white transition-colors duration-150 ${
                    isAudioOnly
                      ? "bg-[#F95F4A] hover:bg-[#ff6d5a]"
                      : "bg-[#232327] hover:bg-[#2e2e33]"
                  }`}
                >
                  <Headphones size={18} />
                </button>
              </div>
            </div>
          </div>
        }
      >
        <CardHeading
          title={words.title}
          detail={isRoutedRoom ? words.detail : null}
          action={
            (isJoining && isSlow) || asksInviteCode ? (
              <button type="button" onClick={cancelEntry} className={QUIET_ACTION}>
                Cancel
              </button>
            ) : null
          }
        />
        {isSignedInUser ? (
          <AccountRow name={previewName} detail={accountDetail}>
            {waitingFor ? null : (
              <button
                onClick={handleSignOut}
                disabled={isSigningOut || isEntering}
                className="h-8 shrink-0 rounded-lg px-2.5 text-[13px] text-[#fafafa]/55 transition-colors hover:bg-white/[0.06] hover:text-[#fafafa] disabled:opacity-50"
              >
                {isSigningOut ? "…" : "Sign out"}
              </button>
            )}
          </AccountRow>
        ) : (
          <GuestRows
            nameInputId={nameInputId}
            name={nameInputValue}
            onNameChange={handleNameInputChange}
            isLocked={isEntering || isRejoining}
            waitingFor={waitingFor}
            signIn={
              <a href={getSignInHref()} className={CARD_GHOST}>
                Sign in
              </a>
            }
          />
        )}

        <div className="space-y-2">
          <DeviceSelect
            icon={isCameraOn ? Video : VideoOff}
            label="Camera"
            emptyLabel="No camera"
            isOn={isCameraOn}
            devices={cameras}
            deviceId={selectedVideoInputDeviceId ?? lastLiveIds.video}
            onSelect={(deviceId) => pickDevice("video", deviceId)}
            onReveal={() => revealDevices("video")}
          />
          <DeviceSelect
            icon={isMicOn ? Mic : MicOff}
            label="Microphone"
            emptyLabel="No mic"
            isOn={isMicOn}
            devices={microphones}
            deviceId={selectedAudioInputDeviceId ?? lastLiveIds.audio}
            onSelect={(deviceId) => pickDevice("audio", deviceId)}
            onReveal={() => revealDevices("audio")}
          />
        </div>

        {isRoutedRoom ? null : entryButton}

        <div className="space-y-1.5">
          <div className="flex min-h-[16px] items-center gap-2">
            <label
              htmlFor={asksInviteCode ? inviteCodeInputId : codeInputId}
              className={`min-w-0 truncate whitespace-nowrap text-[11.5px] font-semibold ${isCodeLabelError ? ERROR_LABEL : "text-[#fafafa]/40"}`}
            >
              {codeLabel}
            </label>
            {isRoutedRoom && isNotFound ? (
              <button
                type="button"
                onClick={startMeeting}
                disabled={!nameReady}
                className={CODE_ROW_ACTION}
              >
                Start a new meeting
              </button>
            ) : null}
            {showsRoomLink && inviteLink === null ? (
              <span id={noLinkReasonId} className="ml-auto shrink-0 text-[11.5px] leading-none text-[#fafafa]/55">
                No shareable link
              </span>
            ) : null}
            {showsRoomLink && matchedRoom && (isRoutedRoom || !isElsewhere) ? (
              <RoomPresenceBadge
                className={inviteLink === null || isElsewhere ? "min-w-0" : "ml-auto"}
                count={matchedRoom.userCount}
                besidesYou={isElsewhere}
              />
            ) : null}
            {isElsewhere ? (
              <button
                type="button"
                onClick={() => enterMeeting("beside")}
                disabled={!canSubmit}
                className={CODE_ROW_ACTION}
              >
                Join here as well
              </button>
            ) : null}
          </div>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              {asksInviteCode ? (
                <input
                  key="invite"
                  id={inviteCodeInputId}
                  type="text"
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) sendInviteCode();
                  }}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={phase.wasWrong || undefined}
                  className={`${CARD_FIELD} !border-[#F95F4A]/60`}
                />
              ) : (
                <input
                  id={codeInputId}
                  type="text"
                  value={codeField.text}
                  ref={shapeTypedCodeEdits}
                  onChange={(e) => changeCode(e.target.value)}
                  onBlur={codeField.settle}
                  onPaste={(e) => {
                    if (isCodeLocked) return;
                    pasteIntoCode(e, e.currentTarget, e.clipboardData.getData("text"));
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing || !canSubmit || isRejoining) return;
                    const input = e.currentTarget;
                    if (codeField.onThisPage && input.value !== joinCode) {
                      applyFieldEdit(input, { start: 0, end: input.value.length, text: joinCode });
                    }
                    joinMeeting();
                  }}
                  placeholder="Enter a code or link"
                  readOnly={isCodeLocked}
                  aria-label={codeLabelOnHome === null ? undefined : "Join with a code"}
                  aria-invalid={codeResolution.tooLong || isNotFound || undefined}
                  aria-describedby={
                    codeResolution.tooLong ? codeProblemId : inviteLink === null ? noLinkReasonId : undefined
                  }
                  className={`${CARD_FIELD} ${codeResolution.tooLong ? "pr-32" : "pr-12"} ${isNotFound ? (isRoutedRoom ? "!border-[#F95F4A]/60" : "!border-[#F95F4A]") : ""}`}
                />
              )}
              {codeResolution.tooLong && !asksInviteCode ? (
                <span
                  id={codeProblemId}
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-md bg-[#141416] px-1.5 text-[12px] text-[#fafafa]/55"
                >
                  Code too long
                </span>
              ) : null}
              {showsRoomLink && inviteLink && linkCopy.status === "failed" ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-12 top-1/2 -translate-y-1/2 rounded-md bg-[#141416] px-1.5 text-[12px] text-[#fafafa]/55"
                >
                  Couldn&apos;t copy
                </span>
              ) : null}
              {!showsRoomLink ? null : inviteLink ? (
                <button
                  type="button"
                  onClick={() => void linkCopy.copy()}
                  aria-label="Copy joining link"
                  title="Copy joining link"
                  className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#fafafa]/45 transition-colors duration-150 hover:bg-white/[0.06] hover:text-[#fafafa]/80"
                >
                  {linkCopy.status === "copied" ? (
                    <Check size={16} aria-hidden="true" className="text-[#fafafa]/80" />
                  ) : (
                    <Link2 size={16} aria-hidden="true" />
                  )}
                </button>
              ) : inviteLink === null ? (
                <button
                  type="button"
                  disabled
                  aria-label="Copy joining link"
                  aria-describedby={noLinkReasonId}
                  className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 cursor-not-allowed items-center justify-center rounded-lg text-[#fafafa]/25"
                >
                  <Link2Off size={16} aria-hidden="true" />
                </button>
              ) : null}
              <span aria-live="polite" className="sr-only">
                {linkCopy.status === "copied"
                  ? "Link copied"
                  : linkCopy.status === "failed"
                    ? "Couldn't copy link"
                    : ""}
              </span>
            </div>
            {isRoutedRoom ? null : (
              <button
                type="button"
                onClick={asksInviteCode ? sendInviteCode : joinMeeting}
                {...joinHandlers}
                disabled={asksInviteCode ? false : !canSubmit}
                className={CARD_JOIN_INLINE}
              >
                {isElsewhere ? "Switch" : "Join"}
              </button>
            )}
          </div>
        </div>
        {isRoutedRoom ? <div className={CARD_JOIN_BAR}>{entryButton}</div> : null}
      </WideCard>
      {shouldRunPreviewVideoEffects && !meetingRunsEffects ? (
        <VideoEffectsBridge
          key={handBacks}
          sourceStream={localStream}
          effects={videoEffects}
          processedVideoTrackRef={processedPreviewTrackRef}
          onStateChange={setOwnEffects}
        />
      ) : null}
      {blockedDevices.length > 0 ? (
        <BlockedMediaDialog
          devices={blockedDevices}
          isRetrying={isRetryingBlocked}
          onRetry={() => void retryBlockedDevices()}
          onClose={() => setBlockedRequests([])}
        />
      ) : null}
      {isEffectsOpen && (
        <VideoEffectsPanel
          variant="dialog"
          effects={videoEffects}
          onEffectsChange={onVideoEffectsChange}
          localStream={previewStream}
          mirrorLocalPreview={mirrorLocalPreview}
          isCameraOff={!isCameraOn}
          status={videoEffectsStatus}
          error={videoEffectsError}
          debugStats={videoEffectsDebugStats}
          activeCount={activeVideoEffectsCount}
          deferPreload={shouldDeferPreviewVideoEffectsPreload}
          cameraPermissionBlocked={isCameraPermissionBlocked}
          showFilters={!isCameraPermissionBlocked}
          onToggleCamera={isAudioOnly ? undefined : toggleCamera}
          onClose={() => setIsEffectsOpen(false)}
        />
      )}
    </div>
  );
}

export default memo(JoinScreen);
