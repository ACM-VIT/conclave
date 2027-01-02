"use client";

import type { RoomAiController } from "./useRoomAi";
import { resolveAiFeatureSettings } from "@conclave/ai/room-settings";

import { AI_DEFAULT_MODELS, AI_ENDPOINTS } from "@conclave/ai/models";

import {
  aiConsentRefusalSchema,
  type AiConsentCompany,
} from "@conclave/meeting-core/ai-consent";
import { isVoiceAssistantSeat, VOICE_ASSISTANT_SESSION } from "@conclave/meeting-core/voice-assistant";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { Socket } from "socket.io-client";
import type { Device as MediasoupDevice, Producer, Transport } from "mediasoup-client/types";
import type {
  ChatMessage,
  DtlsParameters,
  JoinRoomErrorResponse,
  JoinRoomResponse,
  Participant,
  RtpParameters,
  TranscriptMinutesSnapshot,
  TranscriptSegment,
  TransportResponse,
} from "../lib/types";
import { VOICE_AGENT_DISPLAY_NAME } from "../lib/voice-agent";
import {
  buildMicrophoneOpusCodecOptions,
  type AudioProducerNetworkProfile,
} from "../lib/constants";
import { createAdmission, revokeAdmission } from "../lib/admissions";
import { messagesForAi } from "../lib/conclave-assistant";
import { getBrowserNetworkSnapshot } from "../lib/network-information";
import { ServerError } from "../lib/server-error";
import { resolveBrowserSfuClientId } from "../../lib/sfu-client-id";
import { captureGeneration, createHeldDestination } from "../lib/media-captures";

type VoiceAgentStatus = "idle" | "starting" | "running" | "error";

export type VoiceAgentErrorCode = "invalid-key" | "generic";

type JoinInfo = {
  token?: string;
  sfuUrl?: string;
  iceServers?: RTCIceServer[];
  error?: string;
};

type RuntimeState = {
  openAiPc: RTCPeerConnection | null;
  openAiMicStream: MediaStream | null;
  openAiMixContext: AudioContext | null;
  openAiMixDestination: MediaStreamAudioDestinationNode | null;
  openAiMixSources: MediaStreamAudioSourceNode[];
  openAiDataChannel: RTCDataChannel | null;
  sfuSocket: Socket | null;
  producerTransport: Transport | null;
  producer: Producer | null;
  publishing: Promise<void> | null;
  revokeAdmission: (() => void) | null;
};

type UseVoiceAgentParticipantOptions = {
  roomAi?: RoomAiController;
  agreedCompanies: () => AiConsentCompany[];
  // The host's own connection to the meeting, which admits the agent.
  hostSocketRef: React.MutableRefObject<Socket | null>;
  roomId: string;
  isJoined: boolean;
  isAdmin: boolean;
  isMuted: boolean;
  activeSpeakerId: string | null;
  localUserId: string;
  localStream: MediaStream | null;
  participants: Map<string, Participant>;
  recentMessages?: ChatMessage[];
  transcriptSegments?: TranscriptSegment[];
  isTranscriptActive?: boolean;
  meetingMinutes?: TranscriptMinutesSnapshot | null;
  resolveDisplayName?: (userId: string) => string;
  instructions?: string;
  model?: string;
  voice?: string;
};

const DEFAULT_MODEL = AI_DEFAULT_MODELS.voice;
const DEFAULT_VOICE = "marin";
const DEFAULT_INSTRUCTIONS =
  "You are Conclave's in-meeting voice assistant. Answer in one or two short sentences unless asked for detail. Ground answers in the meeting: check the transcript, notes, chat, or participant tools before answering questions about what was said or decided. Never invent meeting content.";
const AGENT_DISPLAY_NAME = VOICE_AGENT_DISPLAY_NAME;
const SOCKET_CONNECT_TIMEOUT_MS = 8000;
const SOCKET_ACK_TIMEOUT_MS = 10000;
const MAX_JOIN_ROOM_REDIRECTS = 1;

const getBrowserAudioNetworkProfile = (): AudioProducerNetworkProfile => {
  const snapshot = getBrowserNetworkSnapshot();
  if (snapshot.emergency) return "emergency";
  if (snapshot.quality === "poor") return "poor";
  if (snapshot.quality === "fair") return "fair";
  return "good";
};

class JoinRoomRedirectError extends Error {
  readonly redirectUrl: string;

  constructor(response: JoinRoomErrorResponse, redirectUrl: string) {
    super(response.error || "Room is hosted by another SFU instance.");
    this.name = "JoinRoomRedirectError";
    this.redirectUrl = redirectUrl;
  }
}

const normalizeJoinRedirectUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
};

const getJoinRoomRedirectError = (
  response: JoinRoomErrorResponse,
): JoinRoomRedirectError | null => {
  const redirectUrl = normalizeJoinRedirectUrl(response.redirectUrl);
  return redirectUrl ? new JoinRoomRedirectError(response, redirectUrl) : null;
};
const SFU_CLIENT_ID = resolveBrowserSfuClientId();
const TURN_URL_PATTERN = /^turns?:/i;
const ACTIVE_SPEAKER_HOLD_MS = 1500;

class VoiceAgentAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VoiceAgentAuthError";
  }
}

const normalizeIceServerUrls = (
  urls: RTCIceServer["urls"] | undefined,
): string[] => {
  if (!urls) return [];
  return (Array.isArray(urls) ? urls : [urls])
    .map((value) => value.trim())
    .filter(Boolean);
};

const buildIceServerWithUrls = (
  iceServer: RTCIceServer,
  urls: string[],
): RTCIceServer => ({
  ...iceServer,
  urls: urls.length === 1 ? urls[0] : urls,
});

const splitIceServersByType = (
  iceServers: RTCIceServer[] | null | undefined,
): { stunIceServers: RTCIceServer[]; turnIceServers: RTCIceServer[] } => {
  const stunIceServers: RTCIceServer[] = [];
  const turnIceServers: RTCIceServer[] = [];

  for (const iceServer of iceServers ?? []) {
    const urls = normalizeIceServerUrls(iceServer.urls);
    if (urls.length === 0) continue;

    const turnUrls = urls.filter((url) => TURN_URL_PATTERN.test(url));
    const stunUrls = urls.filter((url) => !TURN_URL_PATTERN.test(url));

    if (stunUrls.length > 0) {
      stunIceServers.push(buildIceServerWithUrls(iceServer, stunUrls));
    }
    if (turnUrls.length > 0) {
      turnIceServers.push(buildIceServerWithUrls(iceServer, turnUrls));
    }
  }

  return { stunIceServers, turnIceServers };
};

const realtimeClientSecretSchema = z.object({
  value: z.string().trim().optional(),
  client_secret: z.object({ value: z.string().trim().optional() }).optional(),
});
const realtimeClientSecretErrorSchema = z.object({
  error: z.union([
    z.string(),
    z.object({ message: z.string() }).transform(({ message }) => message),
  ]),
});

type RealtimeToolDefinition = {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

type ToolCallPayload = {
  callId: string;
  name: string;
  argumentsText: string;
};

const REALTIME_TOOLS: RealtimeToolDefinition[] = [
  {
    type: "function",
    name: "get_meeting_state",
    description:
      "Get room-level context like participant count, mute state, and who is sharing.",
    parameters: {
      type: "object",
      properties: {
        includeParticipants: {
          type: "boolean",
          description: "Include a compact participant list in the response.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "list_participants",
    description:
      "List participants with speaking-relevant status (muted, camera, hand raise, screen share).",
    parameters: {
      type: "object",
      properties: {
        includeMuted: {
          type: "boolean",
          description: "Whether muted participants should be included.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "get_recent_chat",
    description: "Get recent chat messages for conversation context.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          description: "How many latest chat messages to return.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "get_meeting_transcript",
    description:
      "Get the latest lines of the live meeting transcript. Use this to answer questions about what was said, by whom, or to recap the discussion.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 60,
          description: "How many latest transcript lines to return.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "get_meeting_notes",
    description:
      "Get the running meeting notes: summary, topics, decisions, action items, open questions, and follow-ups. Use this for recaps and to answer what was decided or assigned.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

const parseToolArguments = (raw: string) => {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
};

const normalizeBoolean = (value: unknown, fallback: boolean) =>
  typeof value === "boolean" ? value : fallback;

const normalizeLimit = (value: unknown, fallback = 8, max = 30) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
};

const extractToolCall = (event: unknown): ToolCallPayload | null => {
  if (!event || typeof event !== "object") return null;
  const data = event as Record<string, unknown>;
  const type = typeof data.type === "string" ? data.type : "";

  if (type === "response.output_item.done") {
    const item =
      data.item && typeof data.item === "object"
        ? (data.item as Record<string, unknown>)
        : null;
    if (!item || item.type !== "function_call") return null;
    const callId = typeof item.call_id === "string" ? item.call_id : "";
    const name = typeof item.name === "string" ? item.name : "";
    const argumentsText = typeof item.arguments === "string" ? item.arguments : "{}";
    if (!callId || !name) return null;
    return { callId, name, argumentsText };
  }

  if (type === "response.function_call_arguments.done") {
    const callId = typeof data.call_id === "string" ? data.call_id : "";
    const name = typeof data.name === "string" ? data.name : "";
    const argumentsText =
      typeof data.arguments === "string" ? data.arguments : "{}";
    if (!callId || !name) return null;
    return { callId, name, argumentsText };
  }

  return null;
};

type AudioContextCtor = new (
  contextOptions?: AudioContextOptions,
) => AudioContext;

const createRuntimeState = (): RuntimeState => ({
  openAiPc: null,
  openAiMicStream: null,
  openAiMixContext: null,
  openAiMixDestination: null,
  openAiMixSources: [],
  openAiDataChannel: null,
  sfuSocket: null,
  producerTransport: null,
  producer: null,
  publishing: null,
  revokeAdmission: null,
});

const disconnectMixSources = (runtime: RuntimeState) => {
  for (const source of runtime.openAiMixSources) {
    try {
      source.disconnect();
    } catch {}
  }
  runtime.openAiMixSources = [];
};

const closeRuntimeState = (runtime: RuntimeState) => {
  if (runtime.producer && !runtime.producer.closed) {
    try {
      runtime.producer.close();
    } catch {}
  }
  if (runtime.producerTransport && !runtime.producerTransport.closed) {
    try {
      runtime.producerTransport.close();
    } catch {}
  }
  if (runtime.sfuSocket) {
    try {
      runtime.sfuSocket.disconnect();
    } catch {}
  }
  runtime.revokeAdmission?.();
  runtime.revokeAdmission = null;
  if (runtime.openAiDataChannel) {
    try {
      runtime.openAiDataChannel.close();
    } catch {}
  }
  if (runtime.openAiPc) {
    try {
      runtime.openAiPc.close();
    } catch {}
  }
  disconnectMixSources(runtime);
  if (runtime.openAiMixContext) {
    try {
      void runtime.openAiMixContext.close();
    } catch {}
  }
  runtime.openAiMixContext = null;
  runtime.openAiMixDestination = null;
  if (runtime.openAiMicStream) {
    runtime.openAiMicStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {}
    });
  }
};

const buildRandomId = (prefix: string): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const getAudioContextCtor = (): AudioContextCtor | null => {
  if (typeof window === "undefined") return null;
  const nativeCtor = window.AudioContext as AudioContextCtor | undefined;
  if (nativeCtor) return nativeCtor;
  const webkitCtor = (
    window as Window & {
      webkitAudioContext?: AudioContextCtor;
    }
  ).webkitAudioContext;
  return webkitCtor ?? null;
};

const hasLiveAudioTrack = (stream: MediaStream | null): boolean =>
  Boolean(
    stream?.getAudioTracks().some((track) => track.readyState !== "ended"),
  );

const createSocketConnection = async (
  sfuUrl: string,
  token: string,
): Promise<Socket> => {
  const { io } = await import("socket.io-client");
  const socket = io(sfuUrl, {
    transports: ["websocket", "polling"],
    timeout: SOCKET_CONNECT_TIMEOUT_MS,
    reconnection: false,
    auth: { token },
  });

  return new Promise<Socket>((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      socket.off("connect", onConnect);
      socket.off("connect_error", onConnectError);
    };

    const timeoutId = window.setTimeout(() => {
      cleanup();
      socket.disconnect();
      reject(new Error("Voice agent socket connect timeout."));
    }, SOCKET_CONNECT_TIMEOUT_MS);

    const onConnect = () => {
      cleanup();
      resolve(socket);
    };

    const onConnectError = (error: Error) => {
      cleanup();
      socket.disconnect();
      reject(error);
    };

    socket.once("connect", onConnect);
    socket.once("connect_error", onConnectError);
  });
};

const joinRoomAsAgent = async (
  socket: Socket,
  roomId: string,
  sessionId: string,
  admissionCode: string | undefined,
): Promise<JoinRoomResponse> => {
  return new Promise<JoinRoomResponse>((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      settled = true;
      reject(new Error("Voice agent joinRoom acknowledgement timeout."));
    }, SOCKET_ACK_TIMEOUT_MS);

    socket.emit(
      "joinRoom",
      {
        roomId,
        sessionId,
        displayName: AGENT_DISPLAY_NAME,
        ...(admissionCode ? { admissionCode } : {}),
      },
      (response: JoinRoomResponse | JoinRoomErrorResponse) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        if ("error" in response) {
          reject(getJoinRoomRedirectError(response) ?? new ServerError(response.error));
          return;
        }
        if (response.status === "waiting") {
          reject(new Error("Voice agent is waiting for room admission."));
          return;
        }
        resolve(response);
      },
    );
  });
};

const createProducerTransport = async (
  socket: Socket,
  device: MediasoupDevice,
  iceServers?: RTCIceServer[],
): Promise<Transport> => {
  const transportResponse = await new Promise<TransportResponse>((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      settled = true;
      reject(new Error("Voice agent createProducerTransport acknowledgement timeout."));
    }, SOCKET_ACK_TIMEOUT_MS);

    socket.emit(
      "createProducerTransport",
      (response: TransportResponse | { error: string }) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        if ("error" in response) {
          reject(new ServerError(response.error));
          return;
        }
        resolve(response);
      },
    );
  });

  const transport = device.createSendTransport({
    ...transportResponse,
    iceServers,
  });

  transport.on(
    "connect",
    (
      { dtlsParameters }: { dtlsParameters: DtlsParameters },
      callback: () => void,
      errback: (error: Error) => void,
    ) => {
      let settled = false;
      const timeoutId = window.setTimeout(() => {
        settled = true;
        errback(
          new Error("Voice agent connectProducerTransport acknowledgement timeout."),
        );
      }, SOCKET_ACK_TIMEOUT_MS);

      socket.emit(
        "connectProducerTransport",
        { transportId: transport.id, dtlsParameters },
        (response: { success: boolean } | { error: string }) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          if ("error" in response) {
            errback(new ServerError(response.error));
            return;
          }
          callback();
        },
      );
    },
  );

  transport.on(
    "produce",
    (
      {
        kind,
        rtpParameters,
        appData,
      }: {
        kind: "audio" | "video";
        rtpParameters: RtpParameters;
        appData: { type?: string; paused?: boolean };
      },
      callback: ({ id }: { id: string }) => void,
      errback: (error: Error) => void,
    ) => {
      let settled = false;
      const timeoutId = window.setTimeout(() => {
        settled = true;
        errback(new Error("Voice agent produce acknowledgement timeout."));
      }, SOCKET_ACK_TIMEOUT_MS);

      socket.emit(
        "produce",
        { kind, rtpParameters, appData },
        (response: { producerId: string } | { error: string }) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          if ("error" in response) {
            errback(new ServerError(response.error));
            return;
          }
          callback({ id: response.producerId });
        },
      );
    },
  );

  return transport;
};

const waitForDataChannelOpen = (channel: RTCDataChannel) => {
  if (channel.readyState === "open") {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error("Realtime data channel open timeout."));
    }, 6000);

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      channel.removeEventListener("open", onOpen);
      channel.removeEventListener("error", onError);
    };

    const onOpen = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error("Realtime data channel failed to open."));
    };

    channel.addEventListener("open", onOpen);
    channel.addEventListener("error", onError);
  });
};

export function useVoiceAgentParticipant({
  roomAi,
  agreedCompanies,
  hostSocketRef,
  roomId,
  isJoined,
  isAdmin,
  isMuted,
  activeSpeakerId,
  localUserId,
  localStream,
  participants,
  recentMessages = [],
  transcriptSegments = [],
  isTranscriptActive = false,
  meetingMinutes = null,
  resolveDisplayName,
  instructions = DEFAULT_INSTRUCTIONS,
  model = DEFAULT_MODEL,
  voice = DEFAULT_VOICE,
}: UseVoiceAgentParticipantOptions) {
  const voiceSettings = resolveAiFeatureSettings({}, "voice", roomAi?.state.features ?? {});
  model = roomAi?.state.features?.voice?.model ?? model;
  const runtimeRef = useRef<RuntimeState>(createRuntimeState());
  const pendingRemoteTrackRef = useRef<MediaStreamTrack | null>(null);
  const mountedRef = useRef(true);
  const roomIdRef = useRef(roomId);
  const isMutedRef = useRef(isMuted);
  const activeSpeakerIdRef = useRef(activeSpeakerId);
  const localUserIdRef = useRef(localUserId);
  const participantsRef = useRef(participants);
  const recentMessagesRef = useRef<ChatMessage[]>([]);
  const transcriptSegmentsRef = useRef(transcriptSegments);
  const isTranscriptActiveRef = useRef(isTranscriptActive);
  const meetingMinutesRef = useRef(meetingMinutes);
  const resolveDisplayNameRef = useRef(resolveDisplayName);
  const lastHeldSpeakerRef = useRef<{ id: string; ts: number } | null>(null);
  const holdExpiryTimeoutRef = useRef<number | null>(null);

  // Agent admissions still to take back. A revoke only lands while the host
  // is in the meeting, and the agent often stops because the host dropped, so
  // one that missed is sent again when the host is back.
  const pendingRevocationsRef = useRef(new Set<string>());
  const flushRevocations = useCallback(() => {
    const hostSocket = hostSocketRef.current;
    if (!hostSocket?.connected) return;
    for (const userKey of pendingRevocationsRef.current) {
      revokeAdmission(hostSocket, userKey).then(
        () => pendingRevocationsRef.current.delete(userKey),
        () => {},
      );
    }
  }, [hostSocketRef]);
  useEffect(() => {
    if (isJoined) flushRevocations();
  }, [isJoined, flushRevocations]);

  const [status, setStatus] = useState<VoiceAgentStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<VoiceAgentErrorCode | null>(null);
  const [seatSession, setSeatSession] = useState<string | null>(null);

  const setSafeStatus = useCallback((next: VoiceAgentStatus) => {
    if (!mountedRef.current) return;
    setStatus(next);
  }, []);

  const setSafeError = useCallback(
    (next: string | null, code: VoiceAgentErrorCode | null = null) => {
      if (!mountedRef.current) return;
      setError(next);
      setErrorCode(next === null ? null : code ?? "generic");
    },
    [],
  );

  useEffect(() => {
    roomIdRef.current = roomId;
  }, [roomId]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    activeSpeakerIdRef.current = activeSpeakerId;
  }, [activeSpeakerId]);

  useEffect(() => {
    localUserIdRef.current = localUserId;
  }, [localUserId]);

  useEffect(() => {
    participantsRef.current = participants;
  }, [participants]);

  useEffect(() => {
    recentMessagesRef.current = messagesForAi(recentMessages);
  }, [recentMessages]);

  useEffect(() => {
    transcriptSegmentsRef.current = transcriptSegments;
  }, [transcriptSegments]);

  useEffect(() => {
    isTranscriptActiveRef.current = isTranscriptActive;
  }, [isTranscriptActive]);

  useEffect(() => {
    meetingMinutesRef.current = meetingMinutes;
  }, [meetingMinutes]);

  useEffect(() => {
    resolveDisplayNameRef.current = resolveDisplayName;
  }, [resolveDisplayName]);

  const stop = useCallback(() => {
    pendingRemoteTrackRef.current = null;
    lastHeldSpeakerRef.current = null;
    if (holdExpiryTimeoutRef.current !== null) {
      window.clearTimeout(holdExpiryTimeoutRef.current);
      holdExpiryTimeoutRef.current = null;
    }
    const runtime = runtimeRef.current;
    runtimeRef.current = createRuntimeState();
    closeRuntimeState(runtime);
    setSafeError(null);
    setSafeStatus("idle");
  }, [setSafeError, setSafeStatus]);

  const failRuntime = useCallback(
    (runtime: RuntimeState, message: string) => {
      if (!mountedRef.current) return;
      if (runtimeRef.current !== runtime) return;
      pendingRemoteTrackRef.current = null;
      lastHeldSpeakerRef.current = null;
      if (holdExpiryTimeoutRef.current !== null) {
        window.clearTimeout(holdExpiryTimeoutRef.current);
        holdExpiryTimeoutRef.current = null;
      }
      runtimeRef.current = createRuntimeState();
      closeRuntimeState(runtime);
      setSafeError(message);
      setSafeStatus("error");
    },
    [setSafeError, setSafeStatus],
  );

  const producePendingTrack = useCallback(async () => {
    const pendingTrack = pendingRemoteTrackRef.current;
    const runtime = runtimeRef.current;
    if (!pendingTrack || !runtime.producerTransport) return;
    if ("contentHint" in pendingTrack) {
      pendingTrack.contentHint = "speech";
    }

    runtime.publishing ??= runtime.producerTransport
      .produce({
        track: pendingTrack,
        codecOptions: buildMicrophoneOpusCodecOptions(
          getBrowserAudioNetworkProfile(),
        ),
        appData: { type: "webcam", paused: false },
      })
      .then((producer) => {
        runtime.producer = producer;
      });
    await runtime.publishing;
  }, []);

  const rebuildOpenAiMix = useCallback(
    async (runtime: RuntimeState) => {
      const context = runtime.openAiMixContext;
      const destination = runtime.openAiMixDestination;
      if (!context || !destination) {
        return;
      }

      disconnectMixSources(runtime);
      const connectedStreamIds = new Set<string>();

      if (holdExpiryTimeoutRef.current !== null) {
        window.clearTimeout(holdExpiryTimeoutRef.current);
        holdExpiryTimeoutRef.current = null;
      }

      const connectStream = (stream: MediaStream | null) => {
        if (!stream || !hasLiveAudioTrack(stream)) {
          return;
        }
        if (connectedStreamIds.has(stream.id)) {
          return;
        }
        try {
          const source = context.createMediaStreamSource(stream);
          source.connect(destination);
          runtime.openAiMixSources.push(source);
          connectedStreamIds.add(stream.id);
        } catch {}
      };

      const now = Date.now();
      let speakerId = activeSpeakerId || null;
      if (speakerId) {
        lastHeldSpeakerRef.current = { id: speakerId, ts: now };
      } else if (
        lastHeldSpeakerRef.current &&
        now - lastHeldSpeakerRef.current.ts <= ACTIVE_SPEAKER_HOLD_MS
      ) {
        speakerId = lastHeldSpeakerRef.current.id;
        const remainingMs =
          ACTIVE_SPEAKER_HOLD_MS - (now - lastHeldSpeakerRef.current.ts) + 20;
        holdExpiryTimeoutRef.current = window.setTimeout(() => {
          holdExpiryTimeoutRef.current = null;
          const current = runtimeRef.current;
          if (current === runtime && current.openAiMixContext) {
            void rebuildOpenAiMixRef.current(current);
          }
        }, Math.max(remainingMs, 0));
      } else {
        lastHeldSpeakerRef.current = null;
      }

      if (!speakerId) {
        if (context.state === "suspended") {
          await context.resume().catch(() => undefined);
        }
        return;
      }

      if (speakerId === localUserId) {
        if (!isMuted) {
          connectStream(localStream);
        }
      } else {
        const speaker = participants.get(speakerId);
        if (speaker && !speaker.isMuted && !isVoiceAssistantSeat(speaker.userId)) {
          connectStream(speaker.audioStream);
          connectStream(speaker.screenShareAudioStream);
        }
      }

      if (context.state === "suspended") {
        await context.resume().catch(() => undefined);
      }
    },
    [activeSpeakerId, isMuted, localStream, localUserId, participants],
  );

  const rebuildOpenAiMixRef = useRef(rebuildOpenAiMix);
  useEffect(() => {
    rebuildOpenAiMixRef.current = rebuildOpenAiMix;
  }, [rebuildOpenAiMix]);

  const buildParticipantSnapshot = useCallback(
    (options?: { includeMuted?: boolean }) => {
      const includeMuted = normalizeBoolean(options?.includeMuted, true);
      const resolver = resolveDisplayNameRef.current;
      return Array.from(participantsRef.current.values())
        .filter((participant) => !isVoiceAssistantSeat(participant.userId))
        .filter((participant) => (includeMuted ? true : !participant.isMuted))
        .map((participant) => ({
          userId: participant.userId,
          displayName: resolver?.(participant.userId) ?? participant.userId,
          muted: participant.isMuted,
          cameraOff: participant.isCameraOff,
          handRaised: participant.isHandRaised,
          hasScreenShare: Boolean(participant.screenShareStream),
        }));
    },
    [],
  );

  const runTool = useCallback(
    async (name: string, rawArgs: string) => {
      const args = parseToolArguments(rawArgs);
      switch (name) {
        case "get_meeting_state": {
          const includeParticipants = normalizeBoolean(
            args.includeParticipants,
            true,
          );
          const participantList = buildParticipantSnapshot({
            includeMuted: true,
          });
          return {
            roomId: roomIdRef.current,
            participantCount: participantList.length,
            localUserMuted: isMutedRef.current,
            screenShareCount: participantList.filter((item) => item.hasScreenShare)
              .length,
            participants: includeParticipants ? participantList : undefined,
          };
        }
        case "list_participants": {
          return {
            roomId: roomIdRef.current,
            participants: buildParticipantSnapshot({
              includeMuted: normalizeBoolean(args.includeMuted, true),
            }),
          };
        }
        case "get_recent_chat": {
          const limit = normalizeLimit(args.limit, 8);
          const messages = recentMessagesRef.current
            .slice(-limit)
            .map((message) => ({
              userId: message.userId,
              displayName: message.displayName,
              content: message.content,
              timestamp: message.timestamp,
            }));
          return {
            roomId: roomIdRef.current,
            count: messages.length,
            messages,
          };
        }
        case "get_meeting_transcript": {
          const limit = normalizeLimit(args.limit, 20, 60);
          const lines = transcriptSegmentsRef.current
            .filter((segment) => segment.isFinal && segment.text.trim())
            .slice(-limit)
            .map((segment) => ({
              speaker: segment.speakerDisplayName,
              text: segment.text,
              atMs: segment.startMs,
            }));
          return {
            roomId: roomIdRef.current,
            transcriptionActive: isTranscriptActiveRef.current,
            count: lines.length,
            lines,
            note:
              lines.length === 0
                ? isTranscriptActiveRef.current
                  ? "Transcription is running but nothing has been said yet."
                  : "Live transcription is off. Suggest turning it on from the Transcript panel if the user wants meeting recall."
                : undefined,
          };
        }
        case "get_meeting_notes": {
          const minutes = meetingMinutesRef.current;
          const hasContent = Boolean(
            minutes &&
              (minutes.summary.trim() ||
                minutes.topics.length > 0 ||
                minutes.decisions.length > 0 ||
                minutes.actionItems.length > 0 ||
                minutes.openQuestions.length > 0 ||
                minutes.followUps.length > 0),
          );
          if (!minutes || !hasContent) {
            return {
              roomId: roomIdRef.current,
              available: false,
              note: "No meeting notes yet. Notes build up while live transcription runs.",
            };
          }
          return {
            roomId: roomIdRef.current,
            available: true,
            summary: minutes.summary,
            topics: minutes.topics,
            decisions: minutes.decisions,
            actionItems: minutes.actionItems,
            openQuestions: minutes.openQuestions,
            followUps: minutes.followUps,
            updatedAt: minutes.updatedAt,
          };
        }
        default:
          return {
            error: `Unknown tool: ${name}`,
          };
      }
    },
    [buildParticipantSnapshot],
  );

  const handleRealtimeToolCall = useCallback(
    async (runtime: RuntimeState, payload: ToolCallPayload) => {
      const channel = runtime.openAiDataChannel;
      if (!channel || channel.readyState !== "open") {
        return;
      }
      const output = await runTool(payload.name, payload.argumentsText);
      channel.send(
        JSON.stringify({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: payload.callId,
            output: JSON.stringify(output),
          },
        }),
      );
      channel.send(
        JSON.stringify({
          type: "response.create",
        }),
      );
    },
    [runTool],
  );

  const buildSessionInstructions = useCallback(() => {
    const resolver = resolveDisplayNameRef.current;
    const participantList = Array.from(participantsRef.current.values())
      .filter((participant) => !isVoiceAssistantSeat(participant.userId))
      .map((participant) => resolver?.(participant.userId) ?? participant.userId)
      .slice(0, 12);
    const recentChatPreview = recentMessagesRef.current
      .slice(-5)
      .map((message) => `${message.displayName}: ${message.content}`)
      .join(" | ");

    return [
      instructions,
      "",
      `Meeting room: ${roomIdRef.current}.`,
      `Local user muted: ${isMutedRef.current ? "yes" : "no"}.`,
      participantList.length > 0
        ? `Participants: ${participantList.join(", ")}.`
        : "Participants: unknown.",
      recentChatPreview
        ? `Recent chat: ${recentChatPreview}`
        : "Recent chat: none.",
      isTranscriptActiveRef.current
        ? "Live transcription is ON. For questions about what was said or decided, call get_meeting_transcript or get_meeting_notes first and quote the meeting rather than guessing."
        : "Live transcription is OFF, so no transcript or notes exist yet. If asked to recall or summarize the meeting, say transcription needs to be turned on from the Transcript panel.",
      "Use available tools when you need up-to-date meeting details before answering.",
      "Keep responses concise and practical for a live meeting.",
      "Respond only when addressed or when there is a clear request in the current speech.",
    ].join("\n");
  }, [instructions]);

  const start = useCallback(async (providedApiKey?: string) => {
    if (!isAdmin) {
      setSafeError("Only admins can start the voice agent.");
      setSafeStatus("error");
      return;
    }
    if (!isJoined || !roomId.trim()) {
      setSafeError("Join a room before starting the voice agent.");
      setSafeStatus("error");
      return;
    }
    if (status === "starting" || status === "running") {
      return;
    }
    const apiKey = providedApiKey?.trim() || "";
    const useRoomKey = Boolean(roomAi?.requestAccessToken && (roomAi.state.openai.source || apiKey));
    if (!voiceSettings.enabled) { setSafeError("The voice assistant is disabled in Room AI settings."); setSafeStatus("error"); return; }
    if (!apiKey && !useRoomKey) {
      setSafeError("Enter your OpenAI API key before starting the voice agent.");
      setSafeStatus("error");
      return;
    }

    setSafeError(null);
    setSafeStatus("starting");

    closeRuntimeState(runtimeRef.current);
    const runtime = createRuntimeState();
    const generation = captureGeneration();
    runtimeRef.current = runtime;
    pendingRemoteTrackRef.current = null;

    try {
      const AudioContextImpl = getAudioContextCtor();
      if (!AudioContextImpl) {
        throw new Error(
          "This browser does not support the audio APIs needed for the voice agent.",
        );
      }
      runtime.openAiMixContext = new AudioContextImpl({
        latencyHint: "interactive",
      });
      runtime.openAiMixDestination =
        createHeldDestination(runtime.openAiMixContext, generation);
      runtime.openAiMicStream = runtime.openAiMixDestination.stream;
      await rebuildOpenAiMix(runtime);

      const agentSessionId = buildRandomId(VOICE_ASSISTANT_SESSION);
      const agentUserId = buildRandomId("voice-agent");
      setSeatSession(agentSessionId);

      const joinInfoResponse = await fetch("/api/sfu/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sfu-client": SFU_CLIENT_ID,
        },
        credentials: "omit",
        body: JSON.stringify({
          roomId,
          sessionId: agentSessionId,
          joinMode: "meeting",
          isHost: false,
          isAdmin: false,
          allowRoomCreation: false,
          user: {
            id: agentUserId,
            email: `${agentUserId}@agent.conclave`,
            name: AGENT_DISPLAY_NAME,
          },
          clientId: SFU_CLIENT_ID,
        }),
      });
      const joinInfo = (await joinInfoResponse.json().catch(() => null)) as JoinInfo | null;
      const token = joinInfo?.token?.trim();
      const sfuUrl = joinInfo?.sfuUrl?.trim();
      if (!joinInfoResponse.ok || !token || !sfuUrl) {
        throw new ServerError(joinInfo?.error ?? "Failed to create SFU token for voice agent.");
      }
      if (runtimeRef.current !== runtime) return;

      // New meetings are locked, and the agent arrives as a guest nobody has
      // let in. The host starting it is the admission: their connection lets
      // in the identity /api/sfu/join gave the agent, and takes that back
      // when the agent stops.
      const agentUserKey = `guest-${agentSessionId}`;
      const revokeAgentAdmission = () => {
        pendingRevocationsRef.current.add(agentUserKey);
        flushRevocations();
      };
      const hostSocket = hostSocketRef.current;
      const admissionCode = hostSocket?.connected
        ? await createAdmission(hostSocket).catch((error) => {
            console.warn("[Voice Agent] Could not admit the agent ahead of its join.", error);
            return undefined;
          })
        : undefined;
      if (runtimeRef.current !== runtime) {
        revokeAgentAdmission();
        return;
      }
      runtime.revokeAdmission = revokeAgentAdmission;

      const connectAgentSocket = async (url: string) => {
        const socket = await createSocketConnection(url, token);
        if (runtimeRef.current !== runtime) {
          socket.disconnect();
          return null;
        }
        runtime.sfuSocket = socket;
        socket.on("disconnect", (reason) => {
          if (reason === "io client disconnect" || runtimeRef.current.sfuSocket !== socket) return;
          failRuntime(runtime, "Voice agent disconnected from SFU.");
        });
        return socket;
      };

      let agentSocket = await connectAgentSocket(sfuUrl);
      let joinRoomResponse: JoinRoomResponse;
      let redirectCount = 0;
      while (true) {
        if (!agentSocket) return;
        try {
          joinRoomResponse = await joinRoomAsAgent(
            agentSocket,
            roomId,
            agentSessionId,
            admissionCode,
          );
          break;
        } catch (error) {
          if (runtimeRef.current !== runtime) return;
          if (
            error instanceof JoinRoomRedirectError &&
            redirectCount < MAX_JOIN_ROOM_REDIRECTS
          ) {
            redirectCount += 1;
            agentSocket.disconnect();
            agentSocket = await connectAgentSocket(error.redirectUrl);
            continue;
          }
          throw error;
        }
      }
      if (runtimeRef.current !== runtime) return;

      const { Device } = await import("mediasoup-client");
      if (runtimeRef.current !== runtime) return;
      const device = new Device();
      await device.load({
        routerRtpCapabilities: joinRoomResponse.rtpCapabilities,
      });
      if (runtimeRef.current !== runtime) return;

      const { stunIceServers, turnIceServers } = splitIceServersByType(
        Array.isArray(joinInfo?.iceServers) ? joinInfo.iceServers : undefined,
      );
      const stunOnlyIceServers =
        stunIceServers.length > 0 ? stunIceServers : undefined;
      const turnFallbackIceServers =
        turnIceServers.length > 0
          ? [...(stunIceServers.length > 0 ? stunIceServers : []), ...turnIceServers]
          : undefined;

      try {
        runtime.producerTransport = await createProducerTransport(
          agentSocket,
          device,
          stunOnlyIceServers,
        );
      } catch (stunTransportError) {
        if (!turnFallbackIceServers) {
          throw stunTransportError;
        }
        console.warn(
          "[Voice Agent] STUN-only transport failed. Retrying with TURN fallback.",
          stunTransportError,
        );
        runtime.producerTransport = await createProducerTransport(
          agentSocket,
          device,
          turnFallbackIceServers,
        );
      }

      if (runtimeRef.current !== runtime || !runtime.sfuSocket?.connected) {
        throw new Error("Voice agent disconnected while starting.");
      }

      const sessionInstructions = [buildSessionInstructions(), !useRoomKey ? voiceSettings.instructions : ""].filter(Boolean).join("\n\n");
      const sessionPayload = {
        session: {
          type: "realtime" as const,
          model,
          instructions: sessionInstructions,
          audio: {
            input: {
              turn_detection: {
                type: "server_vad" as const,
              },
            },
            output: {
              voice,
            },
          },
          tools: REALTIME_TOOLS,
          tool_choice: "auto" as const,
        },
      };

      const roomToken = useRoomKey ? await roomAi!.requestAccessToken!("voice") : null;
      if (runtimeRef.current !== runtime) return;
      const clientSecretResponse = await fetch(
        roomToken ? "/api/conclave/voice" : AI_ENDPOINTS.openai.realtimeClientSecrets,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${roomToken ?? apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            roomToken ? { ...sessionPayload, agreedCompanies: agreedCompanies() } : sessionPayload,
          ),
          credentials: "omit",
          referrerPolicy: "no-referrer",
        },
      );

      const clientSecretBody: unknown = await clientSecretResponse.json().catch(() => null);

      if (runtimeRef.current !== runtime) return;
      const secret = realtimeClientSecretSchema.safeParse(clientSecretBody).data;
      const clientSecret = secret?.client_secret?.value || secret?.value;
      if (!clientSecretResponse.ok || !clientSecret) {
        const reason =
          realtimeClientSecretErrorSchema.safeParse(clientSecretBody).data?.error ??
          "Failed to create voice agent session secret.";
        if (aiConsentRefusalSchema.safeParse(clientSecretBody).success) {
          throw new Error("Conclave could not check what you agreed to. Try again.");
        }
        if (
          clientSecretResponse.status === 401 ||
          clientSecretResponse.status === 403
        ) {
          throw new VoiceAgentAuthError(reason);
        }
        throw new Error(reason);
      }

      runtime.openAiPc = new RTCPeerConnection();
      runtime.openAiDataChannel = runtime.openAiPc.createDataChannel("oai-events");
      runtime.openAiDataChannel.onmessage = (event) => {
        if (runtimeRef.current !== runtime) return;
        if (typeof event.data !== "string") return;
        try {
          const parsed = JSON.parse(event.data) as unknown;
          const toolCall = extractToolCall(parsed);
          if (!toolCall) return;
          void handleRealtimeToolCall(runtime, toolCall).catch((toolError) => {
            const message =
              toolError instanceof Error
                ? toolError.message
                : "Voice agent tool execution failed.";
            setSafeError(message);
          });
        } catch {}
      };
      runtime.openAiPc.ontrack = (event) => {
        if (runtimeRef.current !== runtime) return;
        const audioTrack =
          event.streams?.[0]?.getAudioTracks?.()[0] ??
          (event.track.kind === "audio" ? event.track : null);
        if (!audioTrack) return;
        pendingRemoteTrackRef.current = audioTrack;
        void producePendingTrack().catch((produceError) => {
          failRuntime(
            runtime,
            produceError instanceof Error
              ? produceError.message
              : "Failed to publish voice agent audio to SFU.",
          );
        });
      };

      const micTrack = runtime.openAiMicStream.getAudioTracks()[0];
      if (!micTrack) {
        throw new Error("No available meeting audio track for the voice agent input.");
      }
      runtime.openAiPc.addTrack(micTrack, runtime.openAiMicStream);

      const offer = await runtime.openAiPc.createOffer();
      if (runtimeRef.current !== runtime) return;
      await runtime.openAiPc.setLocalDescription(offer);
      if (runtimeRef.current !== runtime) return;

      const sdpResponse = await fetch(AI_ENDPOINTS.openai.realtimeCalls, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${clientSecret}`,
          "Content-Type": "application/sdp",
        },
        body: offer.sdp ?? "",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (!sdpResponse.ok) {
        const reason = await sdpResponse.text();
        throw new Error(
          `Realtime call failed (${sdpResponse.status}): ${reason || "Unknown error"}`,
        );
      }

      const answerSdp = await sdpResponse.text();
      if (runtimeRef.current !== runtime) return;
      await runtime.openAiPc.setRemoteDescription({
        type: "answer",
        sdp: answerSdp,
      });

      if (runtime.openAiDataChannel) {
        await waitForDataChannelOpen(runtime.openAiDataChannel);
        if (runtimeRef.current !== runtime) return;
        runtime.openAiDataChannel.send(
          JSON.stringify({
            type: "session.update",
            session: {
              type: "realtime",
              ...(!useRoomKey ? {model, instructions: sessionInstructions} : {}),
              audio: {
                input: {
                  turn_detection: {
                    type: "server_vad",
                  },
                },
                output: {
                  voice,
                },
              },
              tools: REALTIME_TOOLS,
              tool_choice: "auto",
            },
          }),
        );
      }

      await producePendingTrack();
      if (runtimeRef.current !== runtime || !runtime.sfuSocket?.connected) {
        throw new Error("Voice agent disconnected while starting.");
      }
      setSafeStatus("running");
      setSafeError(null);
    } catch (startError) {
      closeRuntimeState(runtime);
      if (runtimeRef.current !== runtime) return;
      const message =
        startError instanceof Error
          ? startError.message
          : "Failed to start voice agent.";
      pendingRemoteTrackRef.current = null;
      runtimeRef.current = createRuntimeState();
      setSafeError(
        message,
        startError instanceof VoiceAgentAuthError ? "invalid-key" : "generic",
      );
      setSafeStatus("error");
    }
  }, [
    agreedCompanies,
    buildSessionInstructions,
    failRuntime,
    flushRevocations,
    handleRealtimeToolCall,
    hostSocketRef,
    isAdmin,
    isJoined,
    model,
    roomAi,
    voiceSettings.enabled,
    voiceSettings.instructions,
    producePendingTrack,
    rebuildOpenAiMix,
    roomId,
    setSafeError,
    setSafeStatus,
    status,
    voice,
  ]);

  const clearError = useCallback(() => {
    setSafeError(null);
    if (status === "error") {
      setSafeStatus("idle");
    }
  }, [setSafeError, setSafeStatus, status]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingRemoteTrackRef.current = null;
      lastHeldSpeakerRef.current = null;
      if (holdExpiryTimeoutRef.current !== null) {
        window.clearTimeout(holdExpiryTimeoutRef.current);
        holdExpiryTimeoutRef.current = null;
      }
      const runtime = runtimeRef.current;
      runtimeRef.current = createRuntimeState();
      closeRuntimeState(runtime);
    };
  }, []);

  useEffect(() => {
    if (status === "idle") return;
    if (!isJoined || !isAdmin) {
      stop();
    }
  }, [isAdmin, isJoined, status, stop]);

  useEffect(() => {
    if (status !== "starting" && status !== "running") return;
    const runtime = runtimeRef.current;
    if (!runtime.openAiMixContext || !runtime.openAiMixDestination) return;
    void rebuildOpenAiMix(runtime).catch((mixError) => {
      failRuntime(
        runtime,
        mixError instanceof Error
          ? mixError.message
          : "Failed to refresh voice agent audio input.",
      );
    });
  }, [failRuntime, rebuildOpenAiMix, status]);

  return {
    status,
    isStarting: status === "starting",
    isRunning: status === "running",
    error,
    errorCode,
    seatSession,
    start,
    stop,
    clearError,
  };
}
