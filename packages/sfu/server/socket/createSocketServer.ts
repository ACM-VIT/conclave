import type { Server as HttpServer } from "http";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import { Server as SocketIOServer } from "socket.io";
import { config as defaultConfig } from "../../config/config.js";
import { Logger } from "../../utilities/loggers.js";
import { resolveCorsOrigins } from "../cors.js";
import { isRedisTransientError } from "../redisErrors.js";
import type { SfuState } from "../state.js";
import { attachSocketAuth } from "./auth.js";
import { limitEarlySockets } from "./earlySockets.js";
import { registerConnectionHandlers } from "./registerConnectionHandlers.js";
import { guardRedisPublisher, type RedisPublisherHealth } from "./redisPublisher.js";

// Cap the maximum size of a single inbound message. This is socket.io's own
// default (1 MB) made explicit so it is reviewable and tunable, and so it acts
// as a documented backstop against a client trying to push oversized frames
// (e.g. a huge Yjs/awareness payload) to exhaust memory.
const MAX_HTTP_BUFFER_SIZE = 1_000_000;
const REDIS_UNAVAILABLE_GRACE_MS = 5_000;

export type CreateSocketServerOptions = {
  state: SfuState;
  config?: typeof defaultConfig;
};

export type SocketAdapterLifecycle = {
  mode: "memory" | "redis";
  health: () => RedisPublisherHealth;
  close: () => Promise<void>;
};

export const createSfuSocketServer = (
  httpServer: HttpServer,
  options: CreateSocketServerOptions,
): SocketIOServer => {
  const socketConfig = options.config ?? defaultConfig;

  // The Redis adapter cannot restore Socket.IO sessions. Clients rejoin using
  // the application's own disconnect grace and join snapshots.
  const io = new SocketIOServer(httpServer, {
    cors: {
      // Env-driven allow-list; dev may default to "*", production requires
      // SFU_CORS_ORIGINS unless SFU_ALLOW_OPEN_CORS=1 is explicitly set.
      origin: resolveCorsOrigins(),
      methods: ["GET", "POST"],
    },
    maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE,
    pingInterval: socketConfig.socket.pingIntervalMs,
    pingTimeout: socketConfig.socket.pingTimeoutMs,
  });

  attachSocketAuth(io, { config: options.config });
  limitEarlySockets(io);
  registerConnectionHandlers(io, options.state);

  return io;
};

export const connectSocketAdapter = async (
  io: SocketIOServer,
  options?: { config?: typeof defaultConfig },
): Promise<SocketAdapterLifecycle> => {
  const socketConfig = options?.config ?? defaultConfig;
  const redisUrl = socketConfig.socket.redisUrl;

  if (!redisUrl) {
    if (socketConfig.socket.requireRedisAdapter) {
      throw new Error("Redis Socket.IO adapter is required but not configured.");
    }
    Logger.info("[Socket.IO] Using in-memory adapter");
    return {
      mode: "memory",
      health: () => ({ healthy: true, pending: 0, pendingBytes: 0, dropped: 0, recovering: false }),
      close: async () => {},
    };
  }

  const pubClient = createClient({
    url: redisUrl,
    socket: {
      connectTimeout: socketConfig.socket.redisConnectTimeoutMs,
      reconnectStrategy: (retries) => Math.min(100 + retries * 200, 5000),
    },
    disableOfflineQueue: true,
    commandsQueueMaxLength: 1000,
    commandOptions: { timeout: 2500 },
  });
  const subClient = pubClient.duplicate();
  const publisher = guardRedisPublisher(pubClient, {
    onFailure: (reason, health) => Logger.warn("[Socket.IO] Redis publishing degraded", { reason, ...health }),
  });
  let unavailableSince: number | null = null;
  const trackAvailability = () => {
    unavailableSince = pubClient.isReady && subClient.isReady
      ? null
      : unavailableSince ?? performance.now();
  };
  for (const client of [pubClient, subClient]) {
    client.on("ready", trackAvailability);
    client.on("reconnecting", trackAvailability);
    client.on("end", trackAvailability);
    client.on("error", trackAvailability);
  }

  pubClient.on("error", (error) => {
    const log = isRedisTransientError(error) ? Logger.warn : Logger.error;
    log("[Socket.IO] Redis pub client error", error);
  });
  subClient.on("error", (error) => {
    const log = isRedisTransientError(error) ? Logger.warn : Logger.error;
    log("[Socket.IO] Redis sub client error", error);
  });

  try {
    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(publisher.client, subClient));
    Logger.success("[Socket.IO] Redis adapter connected");
  } catch (error) {
    await Promise.allSettled([pubClient.disconnect(), subClient.disconnect()]);
    throw error;
  }

  return {
    mode: "redis",
    health: () => {
      trackAvailability();
      const health = publisher.health();
      return {
        ...health,
        healthy: unavailableSince === null
          || performance.now() - unavailableSince < REDIS_UNAVAILABLE_GRACE_MS,
      };
    },
    close: async () => {
      publisher.close();
      if (subClient.isOpen) subClient.destroy();
    },
  };
};
