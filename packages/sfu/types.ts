import type {
  Router,
  Producer,
  Consumer,
  ConsumerLayers,
  ConsumerScore,
  WebRtcTransport,
  RtpCapabilities,
  RtpParameters,
  MediaKind,
  DtlsParameters,
  IceCandidate,
} from "mediasoup/types";
import type { Socket } from "socket.io";
import type { SharedBrowserProvider } from "@conclave/meeting-core/shared-browser";
import type { JoinRoomAnswerFields } from "@conclave/meeting-core/join-room-answer";
import type { PresenterName } from "@conclave/meeting-core/public-name";
import type { JoinTransports, JoinTransportsRequest } from "@conclave/meeting-core/join-transports";
import type { OwnSeats } from "@conclave/meeting-core/own-seats";
import type {
  ClientMediaCapabilities,
  WebcamCodecPolicy,
} from "./server/webcamCodecPolicy.js";
import type { ProducerTransportNetworkProfile } from "./server/producerTransportNetworkProfile.js";

export interface RoomInfo {
  id: string;
  userCount: number;
}

export interface GetRoomsResponse {
  rooms: RoomInfo[];
}

export interface RedirectData {
  userId: string;
  newRoomId: string;
}

export interface RedirectNotification {
  roomId?: string;
  userId?: string;
  newRoomId: string;
}

export interface JoinDecisionNotification {
  roomId?: string;
}

export interface ClientOptions {
  id: string;
  socket: Socket;
}

export interface RoomOptions {
  id: string;
  router: Router;
}

export interface JoinRoomData {
  roomId: string;
  sessionId?: string;
  displayName?: string;
  webinarInviteCode?: string;
  meetingInviteCode?: string;
  /** An admission a host created with `admin:createAdmission`. */
  admissionCode?: string;
  mediaCapabilities?: ClientMediaCapabilities;
  transports?: JoinTransportsRequest;
  // The pass from an earlier join to this room, sent on every rejoin.
  roomRecoveryPass?: string;
  ownSeats?: OwnSeats;
}

export interface JoinRoomResponse extends JoinRoomAnswerFields {
  rtpCapabilities: RtpCapabilities;
  existingProducers: ProducerInfo[];
  displayNameSnapshot?: DisplayNameSnapshotEntry[];
  webcamCodecPolicy?: WebcamCodecPolicy;
  transports?: JoinTransports<CreateTransportResponse>;
  // Proof of having been let in, to send back on a rejoin. Absent while
  // waiting, for webinar attendees, and from SFUs that predate it.
  roomRecoveryPass?: string;
}

export interface RoomEndedNotification {
  roomId: string;
  message: string;
  endedBy: string;
}

export interface JoinRoomErrorResponse {
  error: string;
  roomId?: string;
  redirectInstanceId?: string;
  redirectUrl?: string;
  roomEnded?: RoomEndedNotification;
}

export interface ActiveSpeakerChangedNotification {
  roomId: string;
  userId: string | null;
}

export type WebRtcTransportRole = "producer" | "consumer";

export interface CreateTransportResponse {
  id: string;
  iceParameters: object;
  iceCandidates: (IceCandidate & { ip: string })[];
  dtlsParameters: DtlsParameters;
}

export interface ConnectTransportData {
  transportId: string;
  dtlsParameters: DtlsParameters;
}

export interface RestartIceData {
  transport: "producer" | "consumer";
  transportId?: string;
}

export interface RestartIceResponse {
  iceParameters: object;
}

export interface SetProducerTransportNetworkProfileData {
  transportId?: string;
  profile: ProducerTransportNetworkProfile;
}

export interface SetProducerTransportNetworkProfileResponse {
  success: true;
  transportId: string;
  profile: ProducerTransportNetworkProfile;
  maxIncomingBitrate: number;
}

export interface ProduceData {
  transportId: string;
  kind: MediaKind;
  rtpParameters: RtpParameters;
  producerId?: string;
  appData: {
    type: "webcam" | "screen";
    paused?: boolean;
    takeOverFrom?: string;
    webcamReceiverCapacityTransition?: {
      fromProducerId: string;
      nonce: string;
    };
  };
}

export interface ProduceResponse {
  producerId: string;
}

export interface ProduceRefusal {
  error: string;
  code?: string;
  presenter?: PresenterName;
}

export interface ConsumeData {
  transportId?: string;
  producerId: string;
  rtpCapabilities: RtpCapabilities;
  preferredLayers?: ConsumerLayerPreference;
  priority?: number;
  plannedConsumerHandoff?: PlannedConsumerHandoffRequest;
}

export interface CloseConsumerData {
  consumerId: string;
}

export interface PlannedConsumerHandoffRequest {
  requestId: string;
  predecessorConsumerId: string;
}

export interface AbortConsumerHandoffData
  extends PlannedConsumerHandoffRequest {
  producerId: string;
}

export interface AbortConsumerHandoffResponse {
  success: true;
  requestId: string;
  status: "aborted" | "already_aborted" | "absent";
  successorConsumerId?: string;
  predecessorRestored: boolean;
}

export interface ConsumeResponse {
  id: string;
  producerId: string;
  kind: MediaKind;
  rtpParameters: RtpParameters;
  /** Authoritative mediasoup topology; optional for older client contracts. */
  consumerType?: "simple" | "simulcast" | "svc" | "pipe";
  /**
   * Server-side consumer paused state at creation. Audio consumers are
   * created unpaused (#177), so `paused: false` tells the client no
   * resumeConsumer round-trip is needed. Absent on older servers.
   */
  paused?: boolean;
  producerPaused?: boolean;
  score?: ConsumerScore;
  preferredLayers?: ConsumerLayerPreference;
  currentLayers?: ConsumerLayerPreference;
  priority?: number;
  plannedConsumerHandoffRequestId?: string;
}

export type ConsumerLayerPreference = ConsumerLayers;

export interface SetConsumerPreferencesData {
  consumerId: string;
  preferredLayers?: ConsumerLayerPreference;
  priority?: number | null;
  paused?: boolean;
  requestKeyFrame?: boolean;
}

export interface SetConsumerPreferencesResponse {
  success: boolean;
  consumerId: string;
  producerId: string;
  paused: boolean;
  producerPaused: boolean;
  priority: number;
  preferredLayers?: ConsumerLayerPreference;
  currentLayers?: ConsumerLayerPreference;
}

export interface SetConsumerPreferencesBatchData {
  updates: SetConsumerPreferencesData[];
}

export type SetConsumerPreferencesBatchItemResponse =
  | SetConsumerPreferencesResponse
  | {
      error: string;
      consumerId?: string;
    };

export interface SetConsumerPreferencesBatchResponse {
  success: boolean;
  results: SetConsumerPreferencesBatchItemResponse[];
}

export interface ProducerInfo {
  producerId: string;
  producerUserId: string;
  kind: MediaKind;
  type: "webcam" | "screen";
  paused?: boolean;
  roomId?: string;
  /** Creation order: a later producer has a higher value. */
  producerSeq?: number;
}

export interface DisplayNameSnapshotEntry {
  userId: string;
  stayId: string;
  displayName: string;
}

export type WebinarFeedMode = "active-speaker";

export interface WebinarConfigSnapshot {
  enabled: boolean;
  publicAccess: boolean;
  locked: boolean;
  maxAttendees: number;
  attendeeCount: number;
  requiresInviteCode: boolean;
  inviteCodeVersion: string;
  linkSlug: string | null;
  link: string | null;
  feedMode: WebinarFeedMode;
  qaEnabled: boolean;
}

export interface WebinarUpdateRequest {
  enabled?: boolean;
  publicAccess?: boolean;
  locked?: boolean;
  maxAttendees?: number;
  inviteCode?: string | null;
  linkSlug?: string | null;
  qaEnabled?: boolean;
}

export type WebinarQaStatus = "pending" | "answering" | "answered" | "dismissed";

export interface WebinarQaEntry {
  id: string;
  userId: string;
  displayName: string;
  question: string;
  status: WebinarQaStatus;
  askedAt: number;
  updatedAt: number;
  upvotes: number;
  hasUpvoted?: boolean;
  answerText?: string;
  answeredByName?: string;
}

export interface WebinarQaSnapshot {
  roomId: string;
  entries: WebinarQaEntry[];
}

export interface WebinarQaChangedNotification {
  roomId: string;
  entry?: WebinarQaEntry;
  removedId?: string;
}

export interface WebinarQaModerateRequest {
  id: string;
  action: "answering" | "answered" | "dismissed" | "reopen";
  answerText?: string;
}

export interface WebinarHandQueueEntry {
  userId: string;
  displayName: string;
  raisedAt: number;
}

export interface WebinarHandQueueChangedNotification {
  roomId: string;
  queue: WebinarHandQueueEntry[];
}

export interface WebinarPromotedNotification {
  roomId: string;
  rejoinRoomId: string;
  promotedByName?: string;
}

export interface WebinarDemotedNotification {
  roomId: string;
  webinarLinkSlug?: string | null;
}

export interface MeetingConfigSnapshot {
  requiresInviteCode: boolean;
  inviteCodeVersion: string;
}

export interface MeetingUpdateRequest {
  inviteCode?: string | null;
}

export type ScheduledWebinarStatus =
  | "scheduled"
  | "live"
  | "ended"
  | "cancelled";

export interface ScheduledWebinarCoHost {
  email: string;
  name?: string;
}

export interface ScheduledWebinar {
  id: string;
  clientId: string;
  roomId: string;
  linkSlug: string;
  title: string;
  description: string;
  hostEmail: string;
  hostName: string;
  hostUserId: string | null;
  coHosts: ScheduledWebinarCoHost[];
  scheduledStartAt: number;
  scheduledEndAt: number;
  status: ScheduledWebinarStatus;
  publicAccess: boolean;
  maxAttendees: number;
  requiresInviteCode: boolean;
  waitingRoomEnabled: boolean;
  earlyEntryMinutes: number;
  qaEnabled: boolean;
  notes: string;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  liveStartedAt: number | null;
  endedAt: number | null;
  totalJoinCount: number;
  peakAttendeeCount: number;
  webinarLink: string;
  coHostInviteTokenHash: string | null;
  coHostInviteTokenCreatedAt: number | null;
  inviteCodeHash?: string | null;
  isTurnedOff?: boolean;
}

export interface CreateScheduledWebinarRequest {
  title: string;
  description?: string;
  scheduledStartAt: number;
  scheduledEndAt?: number;
  hostEmail?: string;
  hostName?: string;
  coHosts?: ScheduledWebinarCoHost[];
  linkSlug?: string;
  publicAccess?: boolean;
  maxAttendees?: number;
  inviteCode?: string | null;
  waitingRoomEnabled?: boolean;
  earlyEntryMinutes?: number;
  qaEnabled?: boolean;
  notes?: string;
}

export interface UpdateScheduledWebinarRequest {
  title?: string;
  description?: string;
  scheduledStartAt?: number;
  scheduledEndAt?: number;
  hostEmail?: string;
  hostName?: string;
  coHosts?: ScheduledWebinarCoHost[];
  linkSlug?: string;
  publicAccess?: boolean;
  maxAttendees?: number;
  inviteCode?: string | null;
  waitingRoomEnabled?: boolean;
  earlyEntryMinutes?: number;
  qaEnabled?: boolean;
  notes?: string;
  status?: ScheduledWebinarStatus;
}

export type ScheduledMeetingStatus =
  | "scheduled"
  | "live"
  | "ended"
  | "cancelled";

export type ScheduledMeetingEmailNotificationStatus =
  | "not_configured"
  | "pending"
  | "sent"
  | "failed";

export interface ScheduledMeeting {
  id: string;
  clientId: string;
  roomCode: string;
  title: string;
  hostEmail: string;
  hostName: string;
  hostUserId: string | null;
  scheduledStartAt: number;
  scheduledEndAt: number;
  status: ScheduledMeetingStatus;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  source?: "manual" | "booking_link";
  eventTypeId?: string | null;
  attendeeName?: string | null;
  attendeeEmail?: string | null;
  attendeeNote?: string | null;
  attendeeTimeZone?: string | null;
  // Invited people a host removed from the meeting or took admission back
  // from. They knock like anyone else until a host lets them in again.
  googleCalendarEventId?: string | null;
  calendarSyncStatus?: "not_required" | "pending" | "synced" | "failed";
  calendarSyncError?: string | null;
  emailNotificationStatus?: ScheduledMeetingEmailNotificationStatus;
  emailNotificationError?: string | null;
  emailNotificationSentAt?: number | null;
  emailReminderStatus?: ScheduledMeetingEmailNotificationStatus;
  emailReminderError?: string | null;
  emailReminderSentAt?: number | null;
}

export interface CreateScheduledMeetingRequest {
  title: string;
  scheduledStartAt: number;
  scheduledEndAt?: number;
  roomCode?: string;
  hostEmail?: string;
  hostName?: string;
  source?: "manual" | "booking_link";
  eventTypeId?: string;
  attendeeName?: string;
  attendeeEmail?: string;
  attendeeNote?: string;
  attendeeTimeZone?: string;
  googleCalendarEventId?: string;
  calendarSyncStatus?: "not_required" | "pending" | "synced" | "failed";
  calendarSyncError?: string | null;
  emailNotificationStatus?: ScheduledMeetingEmailNotificationStatus;
  emailNotificationError?: string | null;
  emailNotificationSentAt?: number | null;
  emailReminderStatus?: ScheduledMeetingEmailNotificationStatus;
  emailReminderError?: string | null;
  emailReminderSentAt?: number | null;
}

export interface UpdateScheduledMeetingRequest {
  title?: string;
  scheduledStartAt?: number;
  scheduledEndAt?: number;
  roomCode?: string;
  status?: ScheduledMeetingStatus;
  googleCalendarEventId?: string | null;
  calendarSyncStatus?: "not_required" | "pending" | "synced" | "failed";
  calendarSyncError?: string | null;
  emailNotificationStatus?: ScheduledMeetingEmailNotificationStatus;
  emailNotificationError?: string | null;
  emailNotificationSentAt?: number | null;
  emailReminderStatus?: ScheduledMeetingEmailNotificationStatus;
  emailReminderError?: string | null;
  emailReminderSentAt?: number | null;
}

export type SchedulingWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type SchedulingCalendarStatus =
  | "not_connected"
  | "connected"
  | "needs_reconnect"
  | "error";

export interface AvailabilityWindow {
  day: SchedulingWeekday;
  startMinutes: number;
  endMinutes: number;
}

export interface AvailabilityOverride {
  date: string;
  windows: Array<Omit<AvailabilityWindow, "day">>;
  unavailable?: boolean;
}

export interface WeeklyAvailability {
  timeZone: string;
  windows: AvailabilityWindow[];
  overrides: AvailabilityOverride[];
  updatedAt?: number;
}

export interface SchedulingProfile {
  id: string;
  clientId: string;
  userId: string;
  email: string;
  name: string;
  username: string;
  timeZone: string;
  createdAt: number;
  updatedAt: number;
}

export interface SchedulingEventType {
  id: string;
  clientId: string;
  profileId: string;
  userId: string;
  slug: string;
  title: string;
  description: string;
  durationMinutes: number;
  minimumNoticeMinutes: number;
  bookingWindowDays: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  isActive: boolean;
  requiresCalendar: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SchedulingCalendarConnection {
  id: string;
  grantId: string;
  clientId: string;
  profileId: string;
  userId: string;
  provider: "google";
  status: SchedulingCalendarStatus;
  email: string | null;
  calendarId: string;
  accessToken: string | null;
  refreshToken: string | null;
  accessTokenExpiresAt: number | null;
  scopes: string[];
  connectedAt: number;
  updatedAt: number;
  error: string | null;
}

export interface CalendarConnectionSummary {
  provider: "google";
  status: SchedulingCalendarStatus;
  email: string | null;
  calendarId: string;
  connectedAt: number | null;
  updatedAt: number | null;
  error: string | null;
}

export interface AvailableSlot {
  startAt: number;
  endAt: number;
  label: string;
}

export interface PublicSchedulingPage {
  profile: Pick<SchedulingProfile, "name" | "username" | "timeZone">;
  eventType: Pick<
    SchedulingEventType,
    | "id"
    | "slug"
    | "title"
    | "description"
    | "durationMinutes"
    | "minimumNoticeMinutes"
    | "bookingWindowDays"
  >;
}

export interface CreateBookingRequest {
  startAt: number;
  attendeeName: string;
  attendeeEmail: string;
  attendeeNote?: string;
  attendeeTimeZone?: string;
}

export interface BookingConfirmation {
  id: string;
  title: string;
  roomCode: string;
  meetingLink: string;
  startsAt: number;
  endsAt: number;
  hostName: string;
  attendeeName: string;
  attendeeEmail: string;
  calendarEventId: string | null;
  syncStatus: "not_required" | "pending" | "synced" | "failed";
  emailNotificationStatus: ScheduledMeetingEmailNotificationStatus;
}

export interface WebinarLinkResponse {
  slug: string;
  link: string;
  publicAccess: boolean;
  linkVersion: number;
}

export interface WebinarFeedChangedNotification {
  roomId: string;
  speakerUserId: string | null;
  producers: ProducerInfo[];
}

export interface WebinarParticipantJoinedNotification {
  roomId: string;
  userId: string;
  displayName?: string;
}

export interface WebinarAttendeeCountChangedNotification {
  roomId: string;
  attendeeCount: number;
  maxAttendees: number;
}

export interface ToggleMediaData {
  producerId: string;
  paused: boolean;
}

export type VideoQuality = "low" | "standard";

export interface SetVideoQualityNotification {
  quality: VideoQuality;
  roomId?: string;
}

export interface ConsumerTelemetryNotification {
  event:
    | "created"
    | "score"
    | "layerschange"
    | "preferences"
    | "pause"
    | "resume"
    | "producerpause"
    | "producerresume"
    | "closed";
  roomId: string;
  userId: string;
  consumerId: string;
  producerId: string;
  kind: MediaKind;
  score: ConsumerScore;
  paused: boolean;
  producerPaused: boolean;
  priority: number;
  preferredLayers?: ConsumerLayerPreference;
  currentLayers?: ConsumerLayerPreference;
  timestamp: number;
}

export type WebcamReceiverCapacityProofReason =
  | "qualified"
  | "transition_grace"
  | "transition_timeout"
  | "transition_invalid"
  | "producer_missing"
  | "producer_not_current"
  | "producer_not_vp8_simulcast"
  | "producer_not_vp8_single_layer"
  | "producer_paused"
  | "producer_score_low"
  | "producer_replaced"
  | "owner_missing"
  | "owner_disconnected"
  | "receiver_count"
  | "receiver_observer"
  | "receiver_disconnected"
  | "consumer_count"
  | "consumer_missing"
  | "consumer_not_simulcast"
  | "consumer_not_simple"
  | "consumer_paused"
  | "consumer_not_full_layer"
  | "consumer_prefers_lower_layer"
  | "consumer_score_low"
  | "screen_share_active"
  | "room_quality_low"
  | "transport_disconnected"
  | "evaluation_error"
  | "producer_removed"
  | "room_closed";

export type WebcamReceiverCapacityProofBasis =
  | "simulcast-full-layer"
  | "single-layer-transition"
  | "single-layer";

export interface WebcamReceiverCapacityReplacementOffer {
  nonce: string;
  validForMs: number;
  target: "vp8-single-layer";
}

/**
 * Short-lived, server-authoritative evidence that a webcam producer has one
 * healthy receiver. A full-layer simulcast proof may offer one replay-safe
 * transition to an exact VP8 simple successor; transition and steady simple
 * proofs remain producer-bound and fail closed on expiry or revocation.
 */
export interface WebcamReceiverCapacityProofNotification {
  roomId: string;
  producerId: string;
  revision: number;
  eligible: boolean;
  validForMs: number;
  reason: WebcamReceiverCapacityProofReason;
  basis: WebcamReceiverCapacityProofBasis;
  replacementOffer?: WebcamReceiverCapacityReplacementOffer;
  replacesProducerId?: string;
  transitionNonce?: string;
  maxSpatialLayer?: number;
  maxTemporalLayer?: number;
  currentSpatialLayer?: number;
  currentTemporalLayer?: number;
  score?: number;
}

export interface NewProducerNotification {
  producerId: string;
  producerUserId: string;
  kind: MediaKind;
  type: "webcam" | "screen";
  paused?: boolean;
  roomId?: string;
}

export interface ProducerClosedNotification {
  producerId: string;
  producerUserId?: string;
  roomId?: string;
}

export interface UserJoinedNotification {
  userId: string;
  stayId: string;
  displayName?: string;
  roomId?: string;
}

export interface UserLeftNotification {
  userId: string;
  roomId?: string;
}

export interface ChatMessage {
  id: string;
  sendId?: string;
  userId: string;
  displayName: string;
  content: string;
  timestamp: number;
  gif?: ChatGifAttachment;
  image?: ChatImageAttachment;
  isDirect?: boolean;
  dmTargetUserId?: string;
  dmTargetDisplayName?: string;
  replyTo?: ChatReplyPreview;
  /** Encrypted capability for the sender's consented cloned TTS voice. */
  ttsVoiceToken?: string;
  /** Sender dismissed the link preview; clients must not render embeds. */
  suppressEmbeds?: boolean;
  /**
   * Emoji reactions on this message. Always emitted as the complete set so
   * clients replace rather than merge. Absent means none.
   */
  reactions?: ChatMessageReaction[];
}

/** One emoji and every user who reacted with it. Mirrors @conclave/meeting-core. */
export interface ChatMessageReaction {
  emoji: string;
  userIds: string[];
}

/** Caps distinct emoji per message; chat history is in-memory on the room. */
export const MAX_REACTIONS_PER_CHAT_MESSAGE = 12;

export interface ChatReactData {
  messageId?: string;
  emoji?: string;
}

export interface ChatReactionChangedNotification {
  messageId: string;
  reactions: ChatMessageReaction[];
  roomId: string;
}

export interface ChatReplyPreview {
  id: string;
  userId: string;
  displayName: string;
  content: string;
  hasGif?: boolean;
  hasImage?: boolean;
  isDirect?: boolean;
  dmTargetUserId?: string;
}

export interface ChatImageAttachment {
  id: string;
  url: string;
  fileName: string;
  mimeType:
    | "image/jpeg"
    | "image/png"
    | "image/gif"
    | "image/webp"
    | "image/avif";
  size: number;
}

export type ChatGifAttachmentKind = "gif" | "sticker" | "clip";

export interface ChatGifAttachment {
  id: string;
  title: string;
  url: string;
  previewUrl?: string;
  pageUrl?: string;
  width?: number;
  height?: number;
  // Which Klipy media catalog this came from. Absent on legacy messages,
  // which should be treated as "gif". Clips additionally carry `videoUrl`.
  kind?: ChatGifAttachmentKind;
  // Direct MP4 URL for clips. `url` remains a renderable image (the clip's
  // animated GIF) so clients that don't understand clips still show something.
  videoUrl?: string;
  source: "klipy";
}

export interface SendChatData {
  content?: string;
  gif?: ChatGifAttachment;
  image?: Pick<ChatImageAttachment, "id">;
  replyTo?: ChatReplyPreview;
  ttsVoiceToken?: string;
  suppressEmbeds?: boolean;
  sendId?: string;
}

export interface ChatMessageNotification extends ChatMessage {}

export interface ChatHistorySnapshot {
  messages: ChatMessage[];
  roomId: string;
}

export type TranscriptSessionStatus =
  | "idle"
  | "starting"
  | "live"
  | "takeover_needed"
  | "stopping"
  | "error";

export interface TranscriptController {
  userId: string;
  displayName: string;
  connectionId: string;
  startedAt: number;
  lastSeenAt: number;
}

export type TranscriptOpenAiKeySource = "controller" | "global";

export type TranscriptTransportMode = "browser" | "sfu";

export type TranscriptSfuRelayStatus =
  | "available"
  | "disabled"
  | "unsupported"
  | "error";

export interface TranscriptSfuRelayStatusResponse {
  mode: "sfu";
  status: TranscriptSfuRelayStatus;
  available: boolean;
  reason?: string;
  updatedAt: number;
}

export interface TranscriptSfuRelayStartResponse {
  mode: "sfu";
  success: boolean;
  status: TranscriptSfuRelayStatus;
  reason?: string;
  updatedAt: number;
}

export interface TranscriptSfuRelayStartToken {
  token: string;
  expiresAt: number;
  automatic?: boolean;
}

export interface TranscriptSfuRelayStartRequest {
  relayStartToken: string;
}

export interface TranscriptSfuRelayStopResponse {
  success: boolean;
}

export interface TranscriptSessionState {
  roomId: string;
  status: TranscriptSessionStatus;
  controller: TranscriptController | null;
  transcriptModel: string;
  qaModel: string;
  transportMode: TranscriptTransportMode;
  keySource?: TranscriptOpenAiKeySource | null;
  startedAt: number | null;
  updatedAt: number;
  error?: string | null;
}

export type TranscriptAudioSource =
  | "local"
  | "remote"
  | "screen"
  | "mixed"
  | "unknown";

export interface TranscriptSpeaker {
  userId: string;
  displayName: string;
  source: TranscriptAudioSource;
}

export interface TranscriptSegment {
  id: string;
  itemId: string;
  sequence: number;
  speakerUserId: string;
  speakerDisplayName: string;
  source: TranscriptAudioSource;
  text: string;
  startMs: number;
  endMs: number | null;
  isFinal: boolean;
  updatedAt: number;
}

export interface TranscriptSegmentDelta {
  id: string;
  itemId: string;
  sequence: number;
  speaker: TranscriptSpeaker;
  text: string;
  delta: string;
  startMs: number;
  updatedAt: number;
}

export interface TranscriptMinutesEntry {
  id: string;
  text: string;
  speakerUserId?: string;
  speakerDisplayName?: string;
  owner?: string;
  due?: string;
}

export interface TranscriptMinutesSnapshot {
  summary: string;
  topics: TranscriptMinutesEntry[];
  decisions: TranscriptMinutesEntry[];
  actionItems: TranscriptMinutesEntry[];
  openQuestions: TranscriptMinutesEntry[];
  followUps: TranscriptMinutesEntry[];
  updatedAt: number;
  model: string;
}

export interface TranscriptQuestionRequest {
  id: string;
  question: string;
  model?: string;
}

export interface TranscriptQuestionResponse {
  id: string;
  question: string;
  answer: string;
  status: "streaming" | "done" | "error";
  createdAt: number;
  updatedAt: number;
  error?: string;
}

export interface TranscriptTokenCapabilities {
  start: boolean;
  takeover: boolean;
  stop: boolean;
  ask: boolean;
  relayAudio?: boolean;
}

export interface TranscriptTokenResponse {
  roomId: string;
  workerUrl: string;
  token: string;
  expiresAt: number;
  capabilities: TranscriptTokenCapabilities;
}

export interface SendReactionData {
  emoji?: string;
  kind?: "emoji" | "asset";
  value?: string;
  label?: string;
}

export interface ReactionNotification {
  userId: string;
  kind: "emoji" | "asset";
  value: string;
  label?: string;
  timestamp: number;
  roomId?: string;
}

export interface SetHandRaisedData {
  raised: boolean;
}

export interface HandRaisedNotification {
  userId: string;
  raised: boolean;
  timestamp: number;
  roomId?: string;
}

export interface HandRaisedSnapshot {
  users: { userId: string; raised: boolean }[];
  roomId?: string;
}

export interface LaunchBrowserResponse {
  success: boolean;
  noVncUrl?: string;
  provider?: SharedBrowserProvider;
  error?: string;
}

export interface AppsState {
  /** The app presented on the stage. */
  activeAppId: string | null;
  locked: boolean;
  /** Bumped by every change to this state. Older SFUs send none. */
  revision: number;
  /** Apps off the stage whose document the room keeps. */
  savedAppIds: string[];
  /**
   * The presented app's document. A new number means the room started it
   * over, so a client's copy of the earlier one is stale. Null when nothing
   * is presented.
   */
  docGeneration: number | null;
  roomId?: string;
  notInRoom?: true;
}

/** Why a stage command was refused, for clients to explain it. */
export type AppsStageErrorCode = "stale_revision" | "room_full";

export interface AppsOpenData {
  appId: string;
  expectedRevision?: number;
  expectedRoomId?: string;
  options?: Record<string, unknown>;
}

export interface AppsOpenResponse {
  success: boolean;
  activeAppId?: string;
  revision?: number;
  error?: string;
  code?: AppsStageErrorCode;
}

export interface AppsCloseData {
  expectedRevision?: number;
  expectedRoomId?: string;
}

export interface AppsCloseResponse {
  success: boolean;
  revision?: number;
  error?: string;
  code?: AppsStageErrorCode;
}

export interface AppsDiscardData {
  appId: string;
  expectedRevision?: number;
}

export interface AppsDiscardResponse {
  success: boolean;
  revision?: number;
  error?: string;
  code?: AppsStageErrorCode;
}

export interface AppsLockData {
  locked: boolean;
  expectedRevision?: number;
}

export interface AppsLockResponse {
  success: boolean;
  locked?: boolean;
  error?: string;
  code?: AppsStageErrorCode;
}

export interface AppsSyncData {
  appId: string;
  syncMessage: Uint8Array;
  canRetry?: boolean;
  wholeChanges?: boolean;
}

export interface AppsSyncResponse {
  syncMessage: Uint8Array;
  stateVector?: Uint8Array;
  awarenessUpdate?: Uint8Array;
  stagesParts?: true;
  takesUpdateLists?: true;
}

export interface AppsSyncError {
  error: string;
  retryable?: true;
  retryAfterMs?: number;
}

export interface AppsUpdatePart {
  id: string;
  index: number;
  count: number;
}

export interface AppsUpdateData {
  appId: string;
  update?: Uint8Array;
  updates?: Uint8Array[];
  replicaId?: string;
  part?: AppsUpdatePart;
}

export interface AppsRefusedData {
  appId: string;
  replicaId: string;
  reason: string;
}

export interface AppsAwarenessData {
  appId: string;
  awarenessUpdate: Uint8Array;
  clientId?: number;
}

export type {
  Router,
  Producer,
  Consumer,
  ConsumerLayers,
  ConsumerScore,
  WebRtcTransport,
  RtpCapabilities,
  RtpParameters,
  MediaKind,
  DtlsParameters,
};
