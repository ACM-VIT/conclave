import { drainAccountCleanup } from "../accountCleanup.js";
import { deleteAccount } from "../controlPlane/deleteAccount.js";
import { controlPlaneRoute, sendFailure } from "./controlPlaneReplies.js";
import { AI_PROVIDERS, getProviderApiKey, readAiEnvironment, type AiEnvironment } from "@conclave/ai/models";
import { isRoomAiProvider } from "@conclave/ai/room";
import { isAiFeature } from "@conclave/ai/room-settings";
import { aiConsentRefusal, type AiConsentCompany } from "@conclave/meeting-core/ai-consent";
import { ROOM_AI_ENV_FIELDS } from "@conclave/ai/room-server";
import { MAX_BROWSER_GUEST_PASSES } from "@conclave/meeting-core/guest-join-claims";
import { roomEntryRequestSchema, type RoomEntry } from "@conclave/meeting-core/room-entry";
import type { MediaKind } from "mediasoup/types";
import { randomBytes } from "node:crypto";
import cors from "cors";
import express from "express";
import type { Express, NextFunction, Request, Response } from "express";
import type { Server as SocketIOServer } from "socket.io";
import { Admin } from "../../config/classes/Admin.js";
import {
  MAX_CHAT_IMAGE_BYTES,
  type Room,
} from "../../config/classes/Room.js";
import type { ProducerType } from "../../config/classes/Client.js";
import { config as defaultConfig } from "../../config/config.js";
import { Logger } from "../../utilities/loggers.js";
import {
  admitAllPendingUsers,
  applyRoomPolicyUpdate,
  clearAllRaisedHands,
  closeClientProducers,
  closeProducerById,
  admitWaitingGuest,
  allowUserKeys,
  resolveUserKey,
  resolveUserKeys,
  blockUserKey,
  emitPendingUsersSnapshot,
  ensureHost,
  rejectWaitingGuest,
  kickClient,
  rejectAllPendingUsers,
  resolveRoom,
  toClusterSnapshot,
  toRoomSnapshot,
  toWorkerSnapshots,
} from "../admin/controlPlane.js";
import {
  decisionRecordFull,
  includesSuperAdminUserKey,
  isSuperAdminClient,
  NO_ONE_ADMITTED,
  SUPER_ADMIN_REMOVAL_ERROR,
} from "../admin/moderation.js";
import { recordAdminAudit } from "../admin/adminAudit.js";
import { announceRoomAi } from "../socket/handlers/roomAiHandlers.js";
import { createTranscriptSpectatorToken } from "../socket/handlers/transcriptHandlers.js";
import {
  confirmRoomLease,
  getRoomChannelId,
  readRoomBooking,
  holdsRoomLease,
  ROOM_LEASE_UNCONFIRMED_ERROR,
  withSharedWriteScope,
} from "../rooms.js";
import { endRoomForEveryone } from "../endRoom.js";
import { forceDrainRooms } from "../serverShutdown.js";
import { resolveCorsOrigins } from "../cors.js";
import { secretsMatch } from "../secret.js";
import { readBoolean, requestBody } from "../../utilities/untrusted.js";
import { persistenceFenceHoldRequest, persistenceFenceReleaseRequest } from "../persistenceFence.js";
import { registerScheduledWebinarRoutes } from "./scheduledWebinarRoutes.js";
import { registerScheduledMeetingRoutes } from "./scheduledMeetingRoutes.js";
import { bookingInvites } from "../controlPlane/inviteeCommands.js";
import { registerSchedulingRoutes } from "./schedulingRoutes.js";
import { readRouterCapabilities } from "../routerCapabilities.js";
import type { SfuState } from "../state.js";
import type { RedisPublisherHealth } from "../socket/redisPublisher.js";
import { webinarBySlug } from "../controlPlane/webinarCommands.js";
import { attendeeRoomIdOf } from "../scheduledWebinarScheduler.js";
import { canonicalizeClientId } from "../clientIds.js";
import { isGuestUserKey } from "../identity.js";
import {
  consumeChatImageUploadToken,
  createChatImageReadSignature,
  detectChatImageType,
  resolveChatImageCheck,
  sanitizeChatImageFileName,
  SUPPORTED_CHAT_IMAGE_TYPES,
  verifyChatImageReadSignature,
  verifyChatImageUploadToken,
} from "../chatImages.js";
import { moderateChatImage } from "../chatImageModeration.js";
import {
  getBrowserServiceCapabilities,
  getKitesurfBrowsers,
  usesKitesurf,
} from "../browserServiceClient.js";
import { browserAgentAction } from "@conclave/shared-browser/kitesurf";

export type CreateSfuAppOptions = {
  state: SfuState;
  config?: typeof defaultConfig;
  getIo?: () => SocketIOServer | null;
  moderateImage?: typeof moderateChatImage;
  getSocketAdapterHealth?: () => RedisPublisherHealth | null;
};

type ChatImageUploadLocals = {
  chatImageUpload: {
    room: Room;
    clientId: string;
    agreedCompanies: AiConsentCompany[];
  };
};

const hasValidSecret = (req: Request, secret: string): boolean => {
  const provided = req.header("x-sfu-secret");
  return Boolean(provided && secretsMatch(provided, secret));
};

const DEFAULT_SERVER_RESTART_NOTICE =
  "Meeting server is restarting. You will be reconnected automatically.";
const DEFAULT_SERVER_RESTART_NOTICE_MS = 4000;
const MAX_SERVER_RESTART_NOTICE_MS = 30000;
const MAX_OPERATOR_NOTICE_LENGTH = 2000;
const MAX_OPERATOR_REASON_LENGTH = 256;
const MAX_ID_LENGTH = 256;
const MAX_USER_ID_LENGTH = 512;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

const DEFAULT_END_ROOM_MESSAGE =
  "This meeting has been ended by the host.";
const MAX_END_ROOM_DELAY_MS = 30000;

const normalizePlainText = (
  value: unknown,
  options: { maxLength: number; fallback?: string },
): string => {
  const raw = typeof value === "string" ? value.trim() : "";
  const text = raw || options.fallback || "";
  return text.slice(0, options.maxLength);
};

const normalizeIdentifier = (
  value: unknown,
  maxLength = MAX_ID_LENGTH,
): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  if (
    !text ||
    text.length > maxLength ||
    CONTROL_CHARACTER_PATTERN.test(text)
  ) {
    return null;
  }
  return text;
};

const normalizeOperatorReason = (
  value: unknown,
  fallback: string,
): string => {
  return normalizePlainText(value, {
    maxLength: MAX_OPERATOR_REASON_LENGTH,
    fallback,
  });
};

const parseRestartNoticeMs = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_SERVER_RESTART_NOTICE_MS;
  }
  if (value <= 0) {
    return 0;
  }
  return Math.min(Math.floor(value), MAX_SERVER_RESTART_NOTICE_MS);
};

const parseRestartNotice = (value: unknown): string => {
  return normalizePlainText(value, {
    maxLength: MAX_OPERATOR_NOTICE_LENGTH,
    fallback: DEFAULT_SERVER_RESTART_NOTICE,
  });
};

const parseEndRoomDelay = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  if (value <= 0) {
    return 0;
  }
  return Math.min(Math.floor(value), MAX_END_ROOM_DELAY_MS);
};

const parseEndRoomMessage = (value: unknown): string => {
  return normalizePlainText(value, {
    maxLength: MAX_OPERATOR_NOTICE_LENGTH,
    fallback: DEFAULT_END_ROOM_MESSAGE,
  });
};

const getBearerToken = (req: Request): string => {
  const authorization = req.header("authorization") || "";
  return authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length).trim()
    : "";
};

const getRequestOrigin = (
  req: Request,
  configuredOrigin: string,
): string => {
  if (configuredOrigin) return configuredOrigin.replace(/\/$/, "");
  const forwardedProtocol = req
    .header("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const forwardedHost = req.header("x-forwarded-host")?.split(",")[0]?.trim();
  return `${forwardedProtocol || req.protocol}://${forwardedHost || req.get("host")}`;
};

const resolveClientId = (req: Request): string | undefined => {
  const headerValue = normalizeIdentifier(req.header("x-sfu-client")) ?? "";
  const queryValue = normalizeIdentifier(req.query.clientId) ?? "";
  const next = queryValue || headerValue;
  return next ? canonicalizeClientId(next) : undefined;
};

const parseMediaKinds = (value: unknown): MediaKind[] | null | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    return null;
  }
  if (value.length === 0) {
    return undefined;
  }

  const entries: readonly unknown[] = value;
  const kinds: MediaKind[] = [];
  for (const entry of entries) {
    if (entry === "audio" || entry === "video") {
      kinds.push(entry);
      continue;
    }
    return null;
  }
  return kinds;
};

const parseMediaTypes = (value: unknown): ProducerType[] | null | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    return null;
  }
  if (value.length === 0) {
    return undefined;
  }

  const entries: readonly unknown[] = value;
  const types: ProducerType[] = [];
  for (const entry of entries) {
    if (entry === "webcam" || entry === "screen") {
      types.push(entry);
      continue;
    }
    return null;
  }
  return types;
};

export const createSfuApp = ({
  state,
  config = defaultConfig,
  getIo,
  moderateImage = moderateChatImage,
  getSocketAdapterHealth = () => null,
}: CreateSfuAppOptions): Express => {
  const app = express();
  // Env-driven CORS allow-list. Defaults to "*" (unchanged dev behavior); set
  // SFU_CORS_ORIGINS to a comma-separated list to lock origins down in prod.
  const corsOrigins = resolveCorsOrigins();
  app.use(cors({ origin: corsOrigins }));
  const consumedChatImageUploadTokens = new Map<string, number>();

  const requireSecret = (req: Request, res: Response): boolean => {
    if (hasValidSecret(req, config.sfuSecret)) {
      return true;
    }
    res.status(401).json({ error: "Unauthorized" });
    return false;
  };

  const requireIo = (res: Response): SocketIOServer | null => {
    const io = getIo?.() ?? null;
    if (io) {
      return io;
    }
    res.status(503).json({ error: "Socket server unavailable" });
    return null;
  };

  const resolveRoomForAdmin = (
    req: Request,
    res: Response,
  ): ReturnType<typeof resolveRoom> | null => {
    const roomId = normalizeIdentifier(req.params.roomId);
    if (!roomId) {
      res.status(400).json({ error: "Room ID is required" });
      return null;
    }

    const lookup = resolveRoom(state, roomId, {
      clientId: resolveClientId(req),
    });

    if ("error" in lookup) {
      res.status(lookup.candidates ? 409 : 404).json({
        error: lookup.error,
        ...(lookup.candidates ? { candidates: lookup.candidates } : {}),
      });
      return null;
    }

    return lookup;
  };

  const handleUserMediaControl = (
    req: Request,
    res: Response,
    overrides?: {
      kinds?: MediaKind[];
      types?: ProducerType[];
      defaultReason?: string;
    },
  ): void => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const userId = normalizeIdentifier(req.params.userId, MAX_USER_ID_LENGTH);
    if (!userId) {
      res.status(400).json({ error: "User ID is required" });
      return;
    }

    const body = requestBody(req);
    const requestedKinds = overrides?.kinds ?? parseMediaKinds(body.kinds);
    if (requestedKinds === null) {
      res.status(400).json({ error: "Invalid media kinds" });
      return;
    }

    const requestedTypes = overrides?.types ?? parseMediaTypes(body.types);
    if (requestedTypes === null) {
      res.status(400).json({ error: "Invalid media types" });
      return;
    }

    const reason = normalizeOperatorReason(
      body.reason,
      overrides?.defaultReason || "Operator moderation action",
    );

    const result = closeClientProducers({
      io,
      state,
      room: lookup.room,
      userId,
      selector: {
        kinds: requestedKinds,
        types: requestedTypes,
      },
      reason,
    });

    res.json({
      success: true,
      userId,
      affectedProducers: result.closedCount,
      producers: result.closedProducers,
    });
  };

  const handleDrain = async (req: Request, res: Response): Promise<void> => {
    const { draining, force, notice, noticeMs } = requestBody(req);
    if (typeof draining !== "boolean") {
      res.status(400).json({ error: "Invalid draining flag" });
      return;
    }

    state.isDraining = draining;
    Logger.info(`Draining mode ${state.isDraining ? "enabled" : "disabled"}`);

    const shouldForceDrain = state.isDraining && force === true;
    if (!shouldForceDrain) {
      res.json({ draining: state.isDraining, forced: false });
      return;
    }

    const io = getIo?.() ?? null;
    if (!io) {
      Logger.warn("Force drain requested before socket server was ready.");
      res.status(503).json({ error: "Socket server unavailable for force drain" });
      return;
    }

    const drained = await forceDrainRooms(state, io, {
      message: parseRestartNotice(notice),
      noticeMs: parseRestartNoticeMs(noticeMs),
    });

    Logger.warn(
      `Forced drain executed for ${drained.rooms} room(s), disconnecting ${drained.clients} active client(s).`,
    );

    res.json({
      draining: state.isDraining,
      forced: true,
      rooms: drained.rooms,
      clients: drained.clients,
      noticeMs: parseRestartNoticeMs(noticeMs),
    });
  };

  app.get("/health", (_req, res) => {
    const healthyWorkers = state.workers.filter((worker) => !worker.closed);
    const socketAdapter = getSocketAdapterHealth();
    const isHealthy = healthyWorkers.length > 0 && socketAdapter?.healthy !== false;

    const healthData = {
      status: isHealthy ? "healthy" : "unhealthy",
      instanceId: config.instanceId,
      deployId: config.deployId,
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      port: config.port,
      ...(socketAdapter ? { socketAdapter } : {}),
      workers: {
        total: state.workers.length,
        healthy: healthyWorkers.length,
        closed: state.workers.length - healthyWorkers.length,
      },
      calendarTasks: { failed: state.calendarTasks.failed },
    };

    if (!isHealthy) {
      return res.status(503).json(healthData);
    }

    res.json(healthData);
  });

  const authorizeChatImageUpload = (
    req: Request,
    res: Response<unknown, ChatImageUploadLocals>,
    next: NextFunction,
  ): void => {
    const claims = verifyChatImageUploadToken(
      config.sfuSecret,
      getBearerToken(req),
    );
    if (!claims) {
      res.status(401).json({ error: "Image upload authorization expired." });
      return;
    }

    const room = state.rooms.get(claims.roomChannelId);
    const client = room?.getClient(claims.userId);
    if (!room || !client) {
      res.status(410).json({ error: "This room is no longer active." });
      return;
    }
    if (client.isObserver) {
      res
        .status(403)
        .json({ error: "Watch-only attendees cannot upload images." });
      return;
    }
    if (!room.areImageAttachmentsEnabled) {
      res
        .status(403)
        .json({ error: "Image attachments were disabled by the host." });
      return;
    }
    if (room.isChatLocked && !(client instanceof Admin)) {
      res.status(403).json({ error: "Chat is locked by the host." });
      return;
    }

    // Consume the capability before reading the request body. Replays are
    // rejected by this middleware without buffering another multi-megabyte
    // payload in express.raw.
    if (!consumeChatImageUploadToken(claims, consumedChatImageUploadTokens)) {
      res
        .status(401)
        .json({ error: "Image upload authorization was already used." });
      return;
    }
    res.locals.chatImageUpload = {
      room,
      clientId: client.id,
      agreedCompanies: claims.agreedCompanies,
    };
    next();
  };

  app.post(
    "/chat-images",
    authorizeChatImageUpload,
    express.raw({
      type: [...SUPPORTED_CHAT_IMAGE_TYPES],
      limit: MAX_CHAT_IMAGE_BYTES,
    }),
    async (
      req: Request,
      res: Response<unknown, ChatImageUploadLocals>,
    ) => {
      const { room, clientId, agreedCompanies } = res.locals.chatImageUpload;
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(415).json({
          error: "Choose a JPEG, PNG, GIF, WebP, or AVIF image.",
        });
        return;
      }

      const mimeType = detectChatImageType(req.body);
      if (!mimeType) {
        res.status(415).json({
          error: "Choose a JPEG, PNG, GIF, WebP, or AVIF image.",
        });
        return;
      }

      const { settings, apiKey, companies } = resolveChatImageCheck(room, config.openAi.apiKey);
      const refusal = aiConsentRefusal(companies, agreedCompanies);
      if (refusal) {
        res.status(403).json(refusal);
        return;
      }

      const abort = new AbortController();
      const onClose = () => { if (!res.writableEnded) abort.abort(); };
      res.on("close", onClose);
      try {
        // Image safety is an optional AI feature. When the host has turned it
        // off, or no safety model is configured for the deployment or room,
        // uploads proceed without a safety check instead of failing. The
        // file-type, size, and capability checks above still apply. Once a
        // safety model is configured, a failed check still rejects the upload.
        const moderation =
          companies.length > 0
            ? await moderateImage({
                data: req.body,
                mimeType,
                timeoutMs: settings.timeoutMs,
                model: settings.model,
                apiKey,
                signal: abort.signal,
              })
            : null;
        if (abort.signal.aborted) return;
        if (!moderation) {
          Logger.info(
            `Chat image in room ${room.id} accepted without a safety check (${
              settings.enabled
                ? "no image safety model is configured"
                : "image safety is disabled in Room AI settings"
            })`,
          );
        } else if (moderation.blocked) {
          Logger.warn(
            `Blocked chat image in room ${room.id} (categories=${
              moderation.categories.join(",") || "unspecified"
            }${
              moderation.requestId
                ? `, requestId=${moderation.requestId}`
                : ""
            })`,
          );
          res.status(422).json({
            code: "chat_image_moderation_blocked",
            error: "Image not sent. Our safety check flagged it as potentially harmful.",
          });
          return;
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        Logger.warn(
          `Chat image moderation unavailable in room ${room.id}; upload rejected`,
          error,
        );
        res.status(503).json({
          error: "Image safety check is temporarily unavailable. Try again.",
        });
        return;
      } finally {
        res.off("close", onClose);
      }

      const id = randomBytes(24).toString("base64url");
      const signature = createChatImageReadSignature(
        config.sfuSecret,
        room.channelId,
        id,
      );
      const assetPath = `/chat-images/${id}?room=${encodeURIComponent(
        room.channelId,
      )}&signature=${encodeURIComponent(signature)}`;
      const url = new URL(
        assetPath,
        `${getRequestOrigin(req, config.instancePublicUrl)}/`,
      ).toString();
      const fileName = sanitizeChatImageFileName(req.query.name);
      const result = room.addChatImageAsset({
        id,
        url,
        fileName,
        mimeType,
        size: req.body.length,
        data: req.body,
        uploadedBy: clientId,
        createdAt: Date.now(),
        attached: false,
      });
      if (!result.ok) {
        res.status(413).json({ error: result.error });
        return;
      }

      res.status(201).json({
        image: { id, url, fileName, mimeType, size: req.body.length },
      });
    },
  );

  if (usesKitesurf()) getKitesurfBrowsers().assets.serve(app);

  app.get("/chat-images/:assetId", (req, res) => {
    const assetId = normalizeIdentifier(req.params.assetId, 128);
    const roomChannelId = normalizeIdentifier(req.query.room, 512);
    const signature = normalizeIdentifier(req.query.signature, 256);
    if (
      !assetId ||
      !roomChannelId ||
      !signature ||
      !verifyChatImageReadSignature(
        config.sfuSecret,
        roomChannelId,
        assetId,
        signature,
      )
    ) {
      res.status(404).end();
      return;
    }

    const asset = state.rooms.get(roomChannelId)?.getChatImageAsset(assetId);
    if (!asset) {
      res.status(404).end();
      return;
    }

    res.set({
      "Cache-Control": "no-store",
      "Content-Type": asset.mimeType,
      "Content-Length": String(asset.size),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(asset.fileName)}`,
      "X-Content-Type-Options": "nosniff",
    });
    res.send(asset.data);
  });

  // Keep the chat-image authorization middleware ahead of any body parser so
  // replayed capabilities are rejected before request bytes are buffered.
  app.use(express.json());

  const roomAiMember = (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const secret = req.get("x-room-ai-secret") || "";
    if (
      !secretsMatch(secret, config.sfuSecret) &&
      !secretsMatch(
        secret,
        process.env.TRANSCRIPT_TOKEN_SECRET || config.sfuSecret,
      )
    ) {
      res.status(401).json({ error: "Unauthorized" });
      return null;
    }
    const body = requestBody(req);
    const room =
      typeof body.channelId === "string"
        ? state.rooms.get(body.channelId)
        : undefined;
    const member =
      typeof body.userId === "string"
        ? room?.getClient(body.userId)
        : undefined;
    if (
      !room ||
      room.id !== body.roomId ||
      room.clientId !== body.clientId ||
      !member ||
      member.isObserver ||
      (body.requireHost === true && !(member instanceof Admin))
    ) {
      res.status(403).json({ error: "Room membership is no longer active." });
      return null;
    }
    return {room, member, body};
  };

  app.post("/internal/ai/settings", (req: Request, res: Response) => {
    const lookup = roomAiMember(req, res);
    if (!lookup) return;
    const { room, member, body } = lookup;
    const environment = readAiEnvironment(process.env);
    if (body.feature !== undefined) {
      try {
        if (!isAiFeature(body.feature)) throw new Error("Choose an AI feature.");
        room.aiCredentials.configureFeature(body.feature, body.settings, member.id, member instanceof Admin, environment);
        const io = getIo?.();
        if (io) announceRoomAi(io, room, room.aiCredentials.status(environment));
      } catch (error) {
        res.status(403).json({error: error instanceof Error ? error.message : "Could not save AI settings."});
        return;
      }
    }
    res.json({state: room.aiCredentials.status(environment)});
  });

  app.post("/internal/ai/credentials", (req: Request, res: Response) => {
    const lookup = roomAiMember(req, res);
    if (!lookup) return;
    const { room, body } = lookup;
    const result: AiEnvironment = {};
    const environment = readAiEnvironment(process.env);
    for (const field of ROOM_AI_ENV_FIELDS) {
      if (!field.endsWith("_API_KEY") && environment[field]) result[field] = environment[field];
    }
    for (const provider of Array.isArray(body.providers)
      ? body.providers
      : []) {
      if (!isRoomAiProvider(provider)) continue;
      const key =
        getProviderApiKey(environment, provider) ||
        room.aiCredentials.get(provider);
      if (key) result[AI_PROVIDERS[provider].keyEnv] = key;
    }
    if (room.aiCredentials.assistantModel) {
      result.CONCLAVE_ASSISTANT_MODEL = room.aiCredentials.assistantModel;
    }
    result.CONCLAVE_AI_SETTINGS = JSON.stringify(room.aiCredentials.effectiveFeatureSettings(environment));
    res.json(result);
  });


  app.get("/rooms", (req, res) => {
    if (!hasValidSecret(req, config.sfuSecret)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    res.set("Cache-Control", "no-store");
    return res.status(403).json({ error: "Use /admin/rooms for room lists" });
  });

  app.get("/rooms/:roomId", async (req, res) => {
    if (!hasValidSecret(req, config.sfuSecret)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const roomId = normalizeIdentifier(req.params.roomId);
    if (!roomId) {
      return res.status(400).json({ error: "Room ID is required" });
    }

    const clientId = resolveClientId(req) || "conclave";
    const channelId = getRoomChannelId(clientId, roomId);
    // The web asks on behalf of a visitor and shows the headcount only when
    // that visitor belongs to the room or was invited to it. A host blocking
    // or removing someone outranks their invitation.
    const viewerKey = normalizeIdentifier(req.query.viewerKey);
    const viewerProofs = [req.query.viewerProof]
      .flat()
      .flatMap((value) => (typeof value === "string" ? [normalizeIdentifier(value)] : []))
      .filter((value): value is string => Boolean(value));
    const booking = viewerKey?.includes("@")
      ? await readRoomBooking(state, clientId, roomId)
      : null;
    const room = state.rooms.get(channelId);
    const vouchesFor = (userKey: string): boolean => {
      if (viewerProofs.length > MAX_BROWSER_GUEST_PASSES) return false;
      const proofs = viewerProofs.length > 0 ? viewerProofs : [undefined];
      if (
        proofs.some(
          (proof) => room?.isBlocked(userKey, proof) || room?.needsReadmission(userKey, proof),
        )
      ) {
        return false;
      }
      return (
        Boolean(room?.isMemberUserKey(userKey)) ||
        viewerProofs.some((proof) => Boolean(room?.isMemberUserKey("", proof))) ||
        bookingInvites(booking, userKey.toLowerCase())
      );
    };
    const viewerIsMember =
      viewerKey || viewerProofs.length > 0 ? vouchesFor(viewerKey ?? "") : undefined;
    res.set("Cache-Control", "no-store");
    if (!room) {
      return res.json({ room: null, viewerIsMember });
    }

    const ownSeatIds = new Set(
      viewerIsMember
        ? [
            ...(viewerKey && !isGuestUserKey(viewerKey)
              ? room.seatsOfSameGuest(viewerKey, "rights")
              : []),
            ...viewerProofs.flatMap((proof) => room.seatsOfSameGuest("", "rights", proof)),
          ]
        : [],
    );
    return res.json({
      room: {
        id: room.id,
        userCount: room.countOthersPresent(ownSeatIds),
        viewerIsHere: [...ownSeatIds].some((seatId) => room.isInTheCall(seatId)),
      },
      viewerIsMember,
    });
  });

  const routedRoomOf = async (req: Request, requestedClientId: string, requestedRoomId: string) => {
    const clientId = canonicalizeClientId(requestedClientId);
    const attendeeRoomId = req.query.joinMode === "webinar_attendee"
      ? attendeeRoomIdOf(state, await state.controlPlane.read(webinarBySlug(requestedRoomId)), requestedRoomId, clientId)
      : null;
    const roomId = attendeeRoomId ?? requestedRoomId;
    return { clientId, roomId, channelId: getRoomChannelId(clientId, roomId) };
  };

  app.get("/routing/rooms/:clientId/:roomId", async (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const clientId = normalizeIdentifier(req.params.clientId);
    const requestedRoomId = normalizeIdentifier(req.params.roomId);
    if (!clientId) {
      res.status(400).json({ error: "Client ID is required" });
      return;
    }
    if (!requestedRoomId) {
      res.status(400).json({ error: "Room ID is required" });
      return;
    }

    try {
      const { roomId, channelId, clientId: resolvedClientId } = await routedRoomOf(req, clientId, requestedRoomId);
      const assignment = await state.roomRegistry.getAssignment(channelId);

      const owner = assignment?.kind === "placement" ? null : assignment;
      const placement = assignment?.kind === "placement" ? assignment : null;

      res.json({
        requestedRoomId,
        roomId,
        clientId: resolvedClientId,
        channelId,
        registryMode: state.roomRegistry.mode,
        local: state.roomRegistry.isLocalOwner(assignment),
        owner,
        placement,
      });
    } catch (error) {
      Logger.warn("Room routing lookup failed", error);
      res.status(503).json({ error: "Room routing lookup failed" });
    }
  });

  app.post("/routing/placements/:clientId/:roomId", async (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const clientId = normalizeIdentifier(req.params.clientId);
    const requestedRoomId = normalizeIdentifier(req.params.roomId);
    if (!clientId) {
      res.status(400).json({ error: "Client ID is required" });
      return;
    }
    if (!requestedRoomId) {
      res.status(400).json({ error: "Room ID is required" });
      return;
    }

    try {
      const { roomId, channelId, clientId: resolvedClientId } = await routedRoomOf(req, clientId, requestedRoomId);
      // Draining instances keep routing established owners/placements but must
      // not become the first assignment for a new room. The deploy canary asks
      // with allowDraining: it calls a fresh build that stays out of rotation
      // until that call passes.
      const existing = await state.roomRegistry.getAssignment(channelId);
      const allowDraining = readBoolean(requestBody(req), "allowDraining") === true;
      if (state.isDraining && !existing && !allowDraining) {
        res.status(409).json({
          error: "Meeting server is draining",
          draining: true,
        });
        return;
      }
      if (!existing && getSocketAdapterHealth()?.healthy === false) {
        res.set("Retry-After", "2");
        res.status(503).json({ error: "Meeting server is reconnecting" });
        return;
      }

      const result = await state.roomRegistry.reservePlacement({
        channelId,
        clientId: resolvedClientId,
        roomId,
      });
      const assignment = result.ok ? result.placement : result.assignment;
      res.set("Cache-Control", "no-store");
      res.json({
        clientId: resolvedClientId,
        requestedRoomId,
        roomId,
        channelId,
        registryMode: state.roomRegistry.mode,
        local: state.roomRegistry.isLocalOwner(assignment),
        assignment,
      });
    } catch (error) {
      Logger.warn("Room placement reservation failed", error);
      res.set("Retry-After", "2");
      res.status(503).json({ error: "Room placement registry unavailable" });
    }
  });

  const isServing = (): boolean =>
    getSocketAdapterHealth()?.healthy !== false && state.workers.some((worker) => !worker.closed);

  app.post("/routing/entries/:clientId/:roomId", async (req, res) => {
    if (!requireSecret(req, res)) return;
    const clientId = normalizeIdentifier(req.params.clientId);
    const requestedRoomId = normalizeIdentifier(req.params.roomId);
    const request = roomEntryRequestSchema.safeParse(requestBody(req));
    if (!clientId || !requestedRoomId || !request.success) {
      res.status(400).json({ error: "Expected a client ID, a room ID and { reserve, sharedRegistryOnly }" });
      return;
    }

    const { reserve, sharedRegistryOnly } = request.data;
    const { roomRegistry } = state;
    const placesRooms = roomRegistry.mode === "redis" || !sharedRegistryOnly;
    const accepting = placesRooms && !state.isDraining && isServing();
    try {
      const { roomId, channelId, clientId: resolvedClientId } = await routedRoomOf(req, clientId, requestedRoomId);
      const assign = async () => {
        if (!accepting || !reserve) {
          const found = await roomRegistry.getAssignment(channelId);
          return found?.kind === "placement" && !placesRooms ? null : found;
        }
        const reserved = await roomRegistry.reservePlacement({ channelId, clientId: resolvedClientId, roomId });
        return reserved.ok ? reserved.placement : reserved.assignment;
      };
      const [assignment, rtpCapabilities] = await Promise.all([
        assign(),
        readRouterCapabilities(state),
      ]);
      res.set("Cache-Control", "no-store");
      res.json({
        roomId,
        registryMode: roomRegistry.mode,
        accepting,
        draining: state.isDraining,
        local: roomRegistry.isLocalOwner(assignment),
        assignment,
        directUrl: assignment ? assignment.directUrl : roomRegistry.directUrl,
        rtpCapabilities: rtpCapabilities ? { ...rtpCapabilities } : null,
      } satisfies RoomEntry);
    } catch (error) {
      Logger.warn("Room entry lookup failed", error);
      res.set("Retry-After", "2");
      res.status(503).json({ error: "Room registry unavailable" });
    }
  });

  app.get("/status", (req, res) => {
    if (!hasValidSecret(req, config.sfuSecret)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const socketAdapter = getSocketAdapterHealth();
    return res.json({
      instanceId: config.instanceId,
      healthy: isServing(),
      ...(socketAdapter ? { socketAdapter } : {}),
      region: config.region,
      version: config.version,
      draining: state.isDraining,
      rooms: state.rooms.size,
      uptime: process.uptime(),
      capabilities: {
        roomPlacement: 1,
      },
    });
  });

  app.post("/drain", async (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    await handleDrain(req, res);
  });

  // The nightly backup holds this so SQLite and Redis are copied at one point
  // in time: durable writes wait until it is released or its hard timeout.
  // A backup holds this for the moment it copies SQLite and Redis. POST takes
  // or renews the hold for its owner; with renew it only renews, so a backup
  // can prove it held the fence the whole time (a restarted SFU has no hold).
  // A hold another owner has is refused, and DELETE releases only its own.
  app.post("/admin/persistence-fence", async (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }
    const request = persistenceFenceHoldRequest.safeParse(requestBody(req));
    if (!request.success) {
      res.status(400).json({ error: "expected { owner, holdMs } with holdMs from 1000 through 30000" });
      return;
    }
    const { owner, holdMs, renew } = request.data;
    const fence = state.persistenceFence;
    const held = renew ? fence.renew(owner, holdMs) : await fence.hold(owner, holdMs);
    if (!held) {
      res.status(409).json({ held: false, error: renew ? "this owner does not hold the fence" : "another backup holds the fence", instanceId: config.instanceId });
      return;
    }
    res.json({ held: true, until: held.until, owner, instanceId: config.instanceId });
  });

  app.delete("/admin/persistence-fence", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }
    const request = persistenceFenceReleaseRequest.safeParse(requestBody(req));
    if (!request.success) {
      res.status(400).json({ error: "expected { owner }" });
      return;
    }
    const fence = state.persistenceFence;
    const holder = fence.holder();
    if (holder !== null && holder !== request.data.owner) {
      res.status(409).json({ released: false, error: "another backup holds the fence", instanceId: config.instanceId });
      return;
    }
    res.json({ released: fence.release(request.data.owner), instanceId: config.instanceId });
  });

  // Every successful admin mutation lands in the audit trail with the
  // operator identity the web proxy forwards; the admin gateway streams the
  // trail to dashboards.
  app.use("/admin", (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") {
      next();
      return;
    }
    res.on("finish", () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      const operator = req.header("x-sfu-operator")?.trim() || "unknown";
      const path = (req.originalUrl || req.url).split("?")[0] || req.path;
      recordAdminAudit({
        at: Date.now(),
        operator,
        method: req.method,
        path,
        ok: true,
      });
      if (/\/(?:kick|block|remove-non-admins)$/.test(req.path)) {
        Logger.warn(`Operator ${operator} ${req.method} ${path}`);
      }
    });
    next();
  });

  app.use("/admin/rooms", (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || !hasValidSecret(req, config.sfuSecret)) {
      next();
      return;
    }
    const roomId = normalizeIdentifier(decodeURIComponent(req.path.split("/")[1] ?? ""));
    const lookup = roomId ? resolveRoom(state, roomId, { clientId: resolveClientId(req) }) : null;
    const answerOnceWritten = () => {
      const json = res.json.bind(res);
      let landed: boolean | null = null;
      let held: { body: unknown } | null = null;
      const deliver = (body: unknown) =>
        landed === false
          ? res.status(503) && json({ error: ROOM_LEASE_UNCONFIRMED_ERROR })
          : json(body);
      res.json = ((body: unknown) => {
        if (landed !== null) return deliver(body);
        held = { body };
        return res;
      }) as typeof res.json;
      const { writes, settled } = withSharedWriteScope(() => next());
      const finish = (ok: boolean) => {
        landed = ok;
        const waiting = held;
        if (waiting) deliver(waiting.body);
      };
      if (writes === 0) {
        finish(true);
        return;
      }
      settled.then(finish).catch(next);
    };
    if (!lookup || "error" in lookup || holdsRoomLease(state, lookup.room)) {
      answerOnceWritten();
      return;
    }
    confirmRoomLease(state, lookup.room)
      .then((confirmed) => {
        if (confirmed) answerOnceWritten();
        else res.status(503).json({ error: ROOM_LEASE_UNCONFIRMED_ERROR });
      })
      .catch(next);
  });

  app.get("/admin/overview", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    res.json({
      instanceId: config.instanceId,
      version: config.version,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      ...toClusterSnapshot(state),
    });
  });

  app.get("/admin/workers", async (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const workers = await toWorkerSnapshots(state);
    res.json({ workers });
  });

  app.get("/admin/rooms", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const clientId = resolveClientId(req);
    const rooms = Array.from(state.rooms.values())
      .filter((room) => (clientId ? room.clientId === clientId : true))
      .map((room) => toRoomSnapshot(room));

    res.json({
      rooms,
      count: rooms.length,
      ...(clientId ? { clientId } : {}),
    });
  });

  app.get("/admin/rooms/:roomId", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    res.json({ room: toRoomSnapshot(lookup.room) });
  });

  app.post("/admin/rooms/:roomId/policies", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const body = requestBody(req);
    const update = {
      locked: readBoolean(body, "locked"),
      chatLocked: readBoolean(body, "chatLocked"),
      noGuests: readBoolean(body, "noGuests"),
      ttsDisabled: readBoolean(body, "ttsDisabled"),
      dmEnabled: readBoolean(body, "dmEnabled"),
      imageAttachmentsEnabled: readBoolean(body, "imageAttachmentsEnabled"),
      reactionsDisabled: readBoolean(body, "reactionsDisabled"),
      participantUnmuteAllowed: readBoolean(body, "participantUnmuteAllowed"),
      participantVideoAllowed: readBoolean(body, "participantVideoAllowed"),
      participantScreenShareAllowed: readBoolean(body, "participantScreenShareAllowed"),
    };

    const hasUpdates = Object.values(update).some((value) => value !== undefined);
    if (!hasUpdates) {
      res.status(400).json({ error: "No policy changes provided" });
      return;
    }

    const result = applyRoomPolicyUpdate(io, state, lookup.room, update);
    res.json({
      success: true,
      changed: result.changed,
      policies: toRoomSnapshot(lookup.room).policies,
    });
  });

  app.post("/admin/rooms/:roomId/notice", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const body = requestBody(req);
    const message = normalizePlainText(body.message, {
      maxLength: MAX_OPERATOR_NOTICE_LENGTH,
    });
    if (!message) {
      res.status(400).json({ error: "Message is required" });
      return;
    }

    const level =
      body.level === "warning" || body.level === "error" ? body.level : "info";

    io.to(lookup.room.channelId).emit("adminNotice", {
      roomId: lookup.room.id,
      message,
      level,
      timestamp: Date.now(),
      senderUserId: "operator",
    });

    res.json({ success: true });
  });

  app.post("/admin/rooms/:roomId/producers/:producerId/close", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const producerId = normalizeIdentifier(req.params.producerId);
    if (!producerId) {
      res.status(400).json({ error: "Producer ID is required" });
      return;
    }

    const result = closeProducerById(io, state, lookup.room, producerId);
    if (!result.closed) {
      res.status(404).json({ error: "Producer not found" });
      return;
    }

    res.json({ success: true, ...result });
  });

  app.post("/admin/rooms/:roomId/users/:userId/kick", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const userId = normalizeIdentifier(req.params.userId, MAX_USER_ID_LENGTH);
    if (!userId) {
      res.status(400).json({ error: "User ID is required" });
      return;
    }

    const reason = normalizeOperatorReason(
      requestBody(req).reason,
      "Removed by host",
    );
    if (isSuperAdminClient(lookup.room.getClient(userId))) {
      res.status(403).json({ error: SUPER_ADMIN_REMOVAL_ERROR });
      return;
    }
    const kicked = kickClient(lookup.room, userId, reason, { io, state });

    if (kicked.length === 0) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.json({ success: true, userId, reason });
  });

  app.post("/admin/rooms/:roomId/users/:userId/media", (req, res) => {
    handleUserMediaControl(req, res);
  });

  app.post("/admin/rooms/:roomId/users/:userId/mute", (req, res) => {
    handleUserMediaControl(req, res, {
      kinds: ["audio"],
      defaultReason: "Muted by operator",
    });
  });

  app.post("/admin/rooms/:roomId/users/:userId/video-off", (req, res) => {
    handleUserMediaControl(req, res, {
      kinds: ["video"],
      types: ["webcam"],
      defaultReason: "Camera turned off by operator",
    });
  });

  app.post("/admin/rooms/:roomId/users/:userId/stop-screen", (req, res) => {
    handleUserMediaControl(req, res, {
      types: ["screen"],
      defaultReason: "Screen share stopped by operator",
    });
  });

  app.get("/admin/rooms/:roomId/access", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const roomSnapshot = toRoomSnapshot(lookup.room);
    res.json({
      roomId: lookup.room.id,
      channelId: lookup.room.channelId,
      access: roomSnapshot.access,
      pendingUsers: roomSnapshot.pendingUsers,
    });
  });

  app.post("/admin/rooms/:roomId/access/allow", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const body = requestBody(req);
    const userKeys = resolveUserKeys(lookup.room, body.userKeys ?? body.userKey);
    if (userKeys === null) {
      res.status(400).json({ error: "Invalid user key list" });
      return;
    }
    if (userKeys.length === 0) {
      res.status(400).json({ error: "At least one user key is required" });
      return;
    }

    const outcome = allowUserKeys(lookup.room, userKeys, {
      allowWhenLocked: body.allowWhenLocked !== false,
    });
    if (!outcome.ok) {
      res.status(409).json({
        ...decisionRecordFull("admit"),
        roomId: lookup.room.id,
        allowed: [],
        refused: outcome.refused,
        admitted: [],
        access: toRoomSnapshot(lookup.room).access,
      });
      return;
    }
    const { allowed, refused, admitted } = outcome;

    emitPendingUsersSnapshot(lookup.room);

    res.status(allowed.length === 0 ? 409 : 200).json({
      ...(allowed.length === 0
        ? NO_ONE_ADMITTED
        : { success: true }),
      roomId: lookup.room.id,
      allowed,
      refused,
      admitted,
      access: toRoomSnapshot(lookup.room).access,
    });
  });

  app.post("/admin/rooms/:roomId/access/revoke", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const body = requestBody(req);
    const userKeys = resolveUserKeys(lookup.room, body.userKeys ?? body.userKey);
    if (userKeys === null) {
      res.status(400).json({ error: "Invalid user key list" });
      return;
    }
    if (userKeys.length === 0) {
      res.status(400).json({ error: "At least one user key is required" });
      return;
    }

    const revokeLocked = body.revokeLocked !== false;
    for (const userKey of userKeys) {
      lookup.room.revokeAllowedUser(userKey);
      if (revokeLocked) {
        lookup.room.revokeLockedAllowedUser(userKey);
      }
    }

    res.json({
      success: true,
      roomId: lookup.room.id,
      revoked: userKeys.map(lookup.room.publicUserKey),
      access: toRoomSnapshot(lookup.room).access,
    });
  });

  app.post("/admin/rooms/:roomId/access/block", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const body = requestBody(req);
    const userKeys = resolveUserKeys(lookup.room, body.userKeys ?? body.userKey);
    if (userKeys === null) {
      res.status(400).json({ error: "Invalid user key list" });
      return;
    }
    if (userKeys.length === 0) {
      res.status(400).json({ error: "At least one user key is required" });
      return;
    }

    const kickPresent = body.kickPresent !== false;
    if (includesSuperAdminUserKey(lookup.room, userKeys)) {
      res.status(403).json({ error: SUPER_ADMIN_REMOVAL_ERROR });
      return;
    }
    const reason = normalizeOperatorReason(body.reason, "Blocked by operator");
    const kickedUserIds = new Set<string>();
    const rejectedPending: string[] = [];

    for (const userKey of userKeys) {
      const result = blockUserKey(lookup.room, userKey, {
        reason,
        kickPresent,
        io,
        state,
      });
      rejectedPending.push(...result.rejectedPendingUserKeys);
      for (const userId of result.kickedUserIds) {
        kickedUserIds.add(userId);
      }
    }
    ensureHost(io, state, lookup.room);

    emitPendingUsersSnapshot(lookup.room);

    res.json({
      success: true,
      roomId: lookup.room.id,
      blocked: userKeys.map(lookup.room.publicUserKey),
      rejectedPending,
      kickedUserIds: Array.from(kickedUserIds.values()),
      access: toRoomSnapshot(lookup.room).access,
    });
  });

  app.post("/admin/rooms/:roomId/access/unblock", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const body = requestBody(req);
    const userKeys = resolveUserKeys(lookup.room, body.userKeys ?? body.userKey);
    if (userKeys === null) {
      res.status(400).json({ error: "Invalid user key list" });
      return;
    }
    if (userKeys.length === 0) {
      res.status(400).json({ error: "At least one user key is required" });
      return;
    }

    for (const userKey of userKeys) {
      lookup.room.unblockUser(userKey);
    }
    emitPendingUsersSnapshot(lookup.room);

    res.json({
      success: true,
      roomId: lookup.room.id,
      unblocked: userKeys.map(lookup.room.publicUserKey),
      access: toRoomSnapshot(lookup.room).access,
    });
  });

  app.post("/admin/rooms/:roomId/users/remove-non-admins", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const body = requestBody(req);
    const includeAttendees = body.includeAttendees === true;
    const reason = normalizeOperatorReason(
      body.reason,
      "Meeting reset by operator",
    );
    const kickedUserIds: string[] = [];

    // Snapshot clients before iterating: forceRemoveClientNow mutates room.clients.
    for (const client of [...lookup.room.clients.values()]) {
      const seatKey = lookup.room.userKeysById.get(client.id);
      if (client instanceof Admin || (seatKey && lookup.room.isAdminUserKey(seatKey))) {
        continue;
      }
      if (!includeAttendees && client.isWebinarAttendee) {
        continue;
      }
      for (const kickedId of kickClient(lookup.room, client.id, reason, { io, state })) {
        if (!kickedUserIds.includes(kickedId)) kickedUserIds.push(kickedId);
      }
    }

    res.json({
      success: true,
      roomId: lookup.room.id,
      kickedCount: kickedUserIds.length,
      kickedUserIds,
    });
  });

  app.post("/admin/rooms/:roomId/users/:userId/block", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const userId = normalizeIdentifier(req.params.userId, MAX_USER_ID_LENGTH);
    if (!userId) {
      res.status(400).json({ error: "User ID is required" });
      return;
    }

    const userKey = lookup.room.userKeysById.get(userId);
    if (!userKey) {
      res.status(404).json({ error: "User identity not found" });
      return;
    }

    if (includesSuperAdminUserKey(lookup.room, [userKey])) {
      res.status(403).json({ error: SUPER_ADMIN_REMOVAL_ERROR });
      return;
    }

    const reason = normalizeOperatorReason(
      requestBody(req).reason,
      "Blocked by operator",
    );
    blockUserKey(lookup.room, userKey, {
      reason,
      kickPresent: true,
      io,
      state,
    });
    emitPendingUsersSnapshot(lookup.room);

    res.json({
      success: true,
      roomId: lookup.room.id,
      userId,
      userKey: lookup.room.publicUserKey(userKey),
      access: toRoomSnapshot(lookup.room).access,
    });
  });

  app.post("/admin/rooms/:roomId/users/:userId/unblock", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const userId = normalizeIdentifier(req.params.userId, MAX_USER_ID_LENGTH);
    if (!userId) {
      res.status(400).json({ error: "User ID is required" });
      return;
    }

    const bodyUserKey = resolveUserKey(lookup.room, requestBody(req).userKey) ?? "";
    const userKey = lookup.room.userKeysById.get(userId) || bodyUserKey;
    if (!userKey) {
      res.status(404).json({ error: "User identity not found" });
      return;
    }

    lookup.room.unblockUser(userKey);
    emitPendingUsersSnapshot(lookup.room);

    res.json({
      success: true,
      roomId: lookup.room.id,
      userId,
      userKey: lookup.room.publicUserKey(userKey),
      access: toRoomSnapshot(lookup.room).access,
    });
  });

  app.post("/admin/rooms/:roomId/pending/:userKey/admit", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const userKey = resolveUserKey(lookup.room, req.params.userKey);
    if (!userKey) {
      res.status(400).json({ error: "Pending user key is required" });
      return;
    }

    const outcome = admitWaitingGuest(lookup.room, userKey);
    if (!outcome.ok) {
      res.status(409).json(decisionRecordFull("admit"));
      return;
    }
    if (outcome.admitted.length === 0) {
      res.status(404).json({ error: "Pending user not found" });
      return;
    }

    emitPendingUsersSnapshot(lookup.room);
    res.json({ success: true, roomId: lookup.room.id, userKey: lookup.room.publicUserKey(userKey) });
  });

  app.post("/admin/rooms/:roomId/pending/:userKey/reject", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const userKey = resolveUserKey(lookup.room, req.params.userKey);
    if (!userKey) {
      res.status(400).json({ error: "Pending user key is required" });
      return;
    }

    if (rejectWaitingGuest(lookup.room, userKey).length === 0) {
      res.status(404).json({ error: "Pending user not found" });
      return;
    }

    emitPendingUsersSnapshot(lookup.room);
    res.json({ success: true, roomId: lookup.room.id, userKey: lookup.room.publicUserKey(userKey) });
  });

  app.post("/admin/rooms/:roomId/pending/admit-all", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const outcome = admitAllPendingUsers(lookup.room);
    if (!outcome.ok) {
      res.status(409).json(decisionRecordFull("admit"));
      return;
    }
    emitPendingUsersSnapshot(lookup.room);

    res.json({
      success: true,
      admittedCount: outcome.users.length,
      users: outcome.users,
    });
  });

  app.post("/admin/rooms/:roomId/pending/reject-all", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const rejected = rejectAllPendingUsers(lookup.room);
    emitPendingUsersSnapshot(lookup.room);

    res.json({
      success: true,
      rejectedCount: rejected.length,
      users: rejected,
    });
  });

  app.get("/admin/rooms/:roomId/transcript-token", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const operator = req.header("x-sfu-operator")?.trim() || "operator";
    res.json({
      success: true,
      ...createTranscriptSpectatorToken(
        {
          id: lookup.room.id,
          clientId: lookup.room.clientId,
          channelId: lookup.room.channelId,
        },
        operator,
      ),
    });
  });

  app.post("/admin/rooms/:roomId/hands/clear", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const clearedCount = clearAllRaisedHands(io, lookup.room);
    res.json({ success: true, clearedCount });
  });

  app.post("/admin/rooms/:roomId/end", (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    const io = requireIo(res);
    if (!io) {
      return;
    }

    const lookup = resolveRoomForAdmin(req, res);
    if (!lookup || "error" in lookup) {
      return;
    }

    const room = lookup.room;
    const body = requestBody(req);
    const delayMs = parseEndRoomDelay(body.delayMs);
    endRoomForEveryone(io, state, room, {
      message: parseEndRoomMessage(body.message),
      endedBy: "operator",
      closeAfterMs: delayMs,
    });

    res.json({
      success: true,
      roomId: room.id,
      channelId: room.channelId,
      delayMs,
    });
  });

  app.post("/admin/drain", async (req, res) => {
    if (!requireSecret(req, res)) {
      return;
    }

    await handleDrain(req, res);
  });

  // Internal bridge used by the web assistant. Browser session ownership stays
  // with the room's SFU, so an embedded Kitesurf backend and a legacy Chromium
  // service share the same authorization and lifecycle boundary.
  app.get("/internal/browser/health", async (req, res) => {
    if (!requireSecret(req, res)) return;
    try {
      const capabilities = await getBrowserServiceCapabilities();
      res.json({ ok: true, capabilities });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  const authorizeBrowserAgentHost = (
    body: Record<string, unknown>,
    res: Response,
  ): string | null => {
    const roomId = normalizeIdentifier(body.roomId, 512);
    const userId = normalizeIdentifier(body.userId, MAX_USER_ID_LENGTH);
    if (!roomId || !userId) {
      res.status(400).json({ error: "Room ID and user ID are required" });
      return null;
    }
    const room = state.rooms.get(roomId);
    const client = room?.getClient(userId);
    if (!room || !client) {
      res.status(410).json({ error: "This room or host is no longer active" });
      return null;
    }
    if (!room.isAdminClient(client)) {
      res.status(403).json({ error: "Only a current meeting host can use the browser agent" });
      return null;
    }
    if (!usesKitesurf()) {
      res.status(409).json({ error: "The active browser provider does not support agents" });
      return null;
    }
    return roomId;
  };

  app.post("/internal/browser/agent/observe", async (req, res) => {
    if (!requireSecret(req, res)) return;
    const body = requestBody(req);
    const roomId = authorizeBrowserAgentHost(body, res);
    if (!roomId) return;
    try {
      res.json({ observation: await getKitesurfBrowsers().observe(roomId) });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : "Browser inspection failed",
      });
    }
  });

  app.post("/internal/browser/agent/action", async (req, res) => {
    if (!requireSecret(req, res)) return;
    const body = requestBody(req);
    const action = browserAgentAction.safeParse(body.action);
    if (!action.success) {
      res.status(400).json({ error: "A browser action is required" });
      return;
    }
    const roomId = authorizeBrowserAgentHost(body, res);
    if (!roomId) return;
    try {
      await getKitesurfBrowsers().perform(roomId, action.data);
      res.json({ success: true });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : "Browser action failed",
      });
    }
  });

  app.post("/account/delete", controlPlaneRoute("delete account data", async (req, res) => {
    if (!requireSecret(req, res)) return;
    const email = req.header("x-user-email")?.trim().toLowerCase();
    if (!email || email.length > 320 || !/^[^@\s]+@[^@\s]+$/.test(email)) {
      res.status(400).json({ error: "Verified account required" });
      return;
    }
    const result = await state.controlPlane.commit(deleteAccount(email));
    if (!result.ok) {
      sendFailure(res, result);
      return;
    }
    await drainAccountCleanup(state, [result.value]);
    res.json({ success: true });
  }));

  registerScheduledWebinarRoutes(app, {
    state,
    sfuSecret: config.sfuSecret,
    getIo,
  });

  registerScheduledMeetingRoutes(app, {
    state,
    sfuSecret: config.sfuSecret,
  });

  registerSchedulingRoutes(app, {
    state,
    sfuSecret: config.sfuSecret,
  });

  return app;
};
