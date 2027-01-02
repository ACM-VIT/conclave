import type { MediaKind } from "mediasoup/types";
import { Admin } from "../../../config/classes/Admin.js";
import type { ProducerType } from "../../../config/classes/Client.js";
import type { Room } from "../../../config/classes/Room.js";
import type { RedirectData } from "../../../types.js";
import { Logger } from "../../../utilities/loggers.js";
import { canonicalizeClientId } from "../../clientIds.js";
import {
  admitAllPendingUsers,
  applyRoomPolicyUpdate,
  clearAllRaisedHands,
  closeClientProducers,
  closeProducerById,
  closeProducerForMediaKey,
  admitWaitingGuest,
  allowUserKeys,
  resolveUserKey,
  resolveUserKeys,
  applyHostGrant,
  blockUserKey,
  emitPendingUsersSnapshot,
  ensureHost,
  rejectWaitingGuest,
  kickClient,
  rejectAllPendingUsers,
  takeHostAway,
  toPendingUserSnapshots,
  toRoomSnapshot,
} from "../../admin/controlPlane.js";
import {
  decisionRecordFull,
  includesSuperAdminUserKey,
  isSuperAdminClient,
  NO_ONE_ADMITTED_ERROR,
  OWNER_DEMOTION_ERROR,
  OWNER_REMOVAL_ERROR,
  OWNER_TRANSFER_ERROR,
  SUPER_ADMIN_REMOVAL_ERROR,
} from "../../admin/moderation.js";
import {
  confirmRoomLease,
  holdsRoomLease,
  isCurrentRoom,
  ROOM_LEASE_UNCONFIRMED_ERROR,
  withSharedWriteScope,
} from "../../rooms.js";
import { endRoomForEveryone } from "../../endRoom.js";
import { getSocketAuthUser } from "../auth.js";
import type { ConnectionContext } from "../context.js";
import {
  isValidHostCommand,
  STAY_OVER_ERROR,
  WAITING_REQUEST_GONE_ERROR,
  type HostCommand,
} from "@conclave/meeting-core/host-commands";
import { RATE_LIMITS, takeToken } from "../rateLimit.js";
import { respond } from "./ack.js";

export const INVALID_HOST_COMMAND_ERROR = "That request was not valid.";

const DEFAULT_END_ROOM_MESSAGE =
  "This meeting has been ended by the host.";
const MAX_END_ROOM_DELAY_MS = 30000;
const LEAVE_ON_THEIR_OWN_MS = 400;
const MAX_USER_ID_LENGTH = 512;
const MAX_ADMIN_REASON_LENGTH = 256;
const MAX_ADMIN_NOTICE_LENGTH = 2000;
const MAX_ROOM_ID_LENGTH = 256;
const MAX_PRODUCER_ID_LENGTH = 256;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

const normalizePlainText = (
  value: unknown,
  options: { maxLength: number; fallback?: string },
): string => {
  const raw = typeof value === "string" ? value.trim() : "";
  const text = raw || options.fallback || "";
  return text.slice(0, options.maxLength);
};

const normalizeRoomId = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const roomId = value.trim();
  if (
    !roomId ||
    roomId.length > MAX_ROOM_ID_LENGTH ||
    CONTROL_CHARACTER_PATTERN.test(roomId)
  ) {
    return null;
  }
  return roomId;
};

type AdminAck = (response: unknown) => void;

type EndRoomAck = (payload: {
  success: boolean;
  roomId?: string;
  delayMs?: number;
  error?: string;
}) => void;

const normalizeUserId = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const userId = value.trim();
  if (
    !userId ||
    userId.length > MAX_USER_ID_LENGTH ||
    CONTROL_CHARACTER_PATTERN.test(userId)
  ) {
    return null;
  }
  return userId;
};

const normalizeProducerId = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const producerId = value.trim();
  if (
    !producerId ||
    producerId.length > MAX_PRODUCER_ID_LENGTH ||
    CONTROL_CHARACTER_PATTERN.test(producerId)
  ) {
    return null;
  }
  return producerId;
};

const resolveClientId = (context: ConnectionContext): string => {
  const raw = getSocketAuthUser(context.socket)?.clientId;
  return canonicalizeClientId(
    typeof raw === "string" && raw.trim() ? raw.trim() : "default",
  );
};

const ensureAdminRoom = (
  context: ConnectionContext,
  options: { bulk?: boolean } = {},
):
  | {
      room: NonNullable<ConnectionContext["currentRoom"]>;
      adminId: string;
    }
  | { error: string } => {
  const room = context.currentRoom;
  const currentClient = context.currentClient;

  if (!room || !currentClient) {
    return { error: "Room not found" };
  }

  if (!(currentClient instanceof Admin) || currentClient.isObserver) {
    return { error: "Admin privileges required" };
  }

  const limit = options.bulk
    ? RATE_LIMITS.adminBulkAction
    : RATE_LIMITS.adminAction;
  const limitKey = options.bulk ? "admin:bulk" : "admin:action";
  if (!takeToken(context.socket, limitKey, limit)) {
    return { error: "Too many admin requests; please retry shortly" };
  }

  return { room, adminId: currentClient.id };
};

const answersToNobody = ({ room, adminId }: { room: Room; adminId: string }): boolean => {
  const ownKey = room.userKeysById.get(adminId);
  return (
    (ownKey !== undefined && room.isInCharge(ownKey)) ||
    isSuperAdminClient(room.getClient(adminId))
  );
};

const reachesTheOwner = (
  guard: { room: Room; adminId: string },
  userKeys: readonly (string | undefined)[],
): boolean =>
  !answersToNobody(guard) &&
  userKeys.some((userKey) => userKey !== undefined && guard.room.isInCharge(userKey, "removal"));

const toBulkMediaOptions = (
  value: unknown,
): {
  includeAdmins: boolean;
  includeAttendees: boolean;
} => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      includeAdmins: false,
      includeAttendees: false,
    };
  }

  const data = value as {
    includeAdmins?: unknown;
    includeAttendees?: unknown;
  };

  return {
    includeAdmins: data.includeAdmins === true,
    includeAttendees: data.includeAttendees === true,
  };
};

const parseKinds = (value: unknown): MediaKind[] | null | undefined => {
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
  const next: MediaKind[] = [];
  for (const entry of entries) {
    if (entry === "audio" || entry === "video") {
      next.push(entry);
      continue;
    }
    return null;
  }

  return next;
};

const parseTypes = (value: unknown): ProducerType[] | null | undefined => {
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
  const next: ProducerType[] = [];
  for (const entry of entries) {
    if (entry === "webcam" || entry === "screen") {
      next.push(entry);
      continue;
    }
    return null;
  }

  return next;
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
    maxLength: MAX_ADMIN_NOTICE_LENGTH,
    fallback: DEFAULT_END_ROOM_MESSAGE,
  });
};

const performBulkMediaClosure = (options: {
  context: ConnectionContext;
  selector: {
    kinds?: MediaKind[];
    types?: ProducerType[];
  };
  reason: string;
  includeAdmins?: boolean;
  includeAttendees?: boolean;
}): {
  affectedUsers: number;
  affectedProducers: number;
  users: string[];
} => {
  const room = options.context.currentRoom;
  if (!room) {
    return { affectedUsers: 0, affectedProducers: 0, users: [] };
  }

  let affectedUsers = 0;
  let affectedProducers = 0;
  const users: string[] = [];

  for (const client of room.clients.values()) {
    if (!options.includeAdmins && client instanceof Admin) {
      continue;
    }
    if (!options.includeAttendees && client.isWebinarAttendee) {
      continue;
    }

    const result = closeClientProducers({
      io: options.context.io,
      state: options.context.state,
      room,
      userId: client.id,
      selector: options.selector,
      reason: options.reason,
    });

    if (result.closedCount > 0) {
      affectedUsers += 1;
      affectedProducers += result.closedCount;
      users.push(client.id);
    }
  }

  if (affectedProducers > 0) {
    options.context.io.to(room.channelId).emit("admin:bulkMediaEnforced", {
      roomId: room.id,
      reason: options.reason,
      users,
      affectedUsers,
      affectedProducers,
    });
  }

  return { affectedUsers, affectedProducers, users };
};

export const bindAdminListenersOncePerSocket = (
  context: ConnectionContext,
  options: { roomId: string },
): void => {
  const { socket, io, state } = context;

  if (context.adminListenersBound) {
    return;
  }
  context.adminListenersBound = true;

  const onHostAction = ((command: HostCommand, handler: (...args: unknown[]) => unknown) => {
    const answerOnceWritten = (args: unknown[]): unknown => {
      const callback = args.at(-1);
      if (typeof callback !== "function") return handler(...args);
      const answer = callback as AdminAck;
      let landed: boolean | null = null;
      let held: { value: unknown } | null = null;
      const deliver = (value: unknown) =>
        respond(answer, landed === false ? { error: ROOM_LEASE_UNCONFIRMED_ERROR } : value);
      const reply = (value: unknown) => {
        if (landed === null) held = { value };
        else deliver(value);
      };
      const { result, writes, settled } = withSharedWriteScope(() =>
        handler(...args.slice(0, -1), reply),
      );
      const finish = (ok: boolean) => {
        landed = ok;
        const waiting = held;
        if (waiting) deliver(waiting.value);
      };
      const isPending = Boolean(
        result && typeof (result as PromiseLike<unknown>).then === "function",
      );
      if (!isPending && writes === 0) {
        finish(true);
        return undefined;
      }
      return Promise.resolve(result)
        .then(() => settled)
        .then(finish);
    };
    const leased = (...args: unknown[]) => {
      const last = args.at(-1);
      const callback = typeof last === "function" ? (last as AdminAck) : undefined;
      if (!isValidHostCommand(command, args)) {
        respond(callback, { error: INVALID_HOST_COMMAND_ERROR });
        return undefined;
      }
      const room = context.currentRoom;
      if (!room || holdsRoomLease(state, room)) return answerOnceWritten(args);
      return confirmRoomLease(state, room).then((confirmed) => {
        if (confirmed && context.currentRoom === room && isCurrentRoom(state, room)) {
          return answerOnceWritten(args);
        }
        respond(callback, { error: ROOM_LEASE_UNCONFIRMED_ERROR });
        return undefined;
      });
    };
    Object.defineProperty(leased, "length", { value: handler.length });
    return socket.on(command, leased);
  }) as (command: HostCommand, handler: (...args: never[]) => unknown) => unknown;

  onHostAction("kickUser", ({ userId: targetId, stayId, keepOut }: { userId: string; stayId?: string; keepOut?: boolean }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    const normalizedTargetId = normalizeUserId(targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }
    if (stayId !== undefined && guard.room.getClient(normalizedTargetId)?.stayId !== stayId) {
      respond(cb, { error: STAY_OVER_ERROR });
      return;
    }
    const ownKey = guard.room.userKeysById.get(guard.adminId);
    const targetKey = guard.room.userKeysById.get(normalizedTargetId);
    if (
      normalizedTargetId === guard.adminId ||
      (ownKey !== undefined &&
        targetKey !== undefined &&
        guard.room.isSamePerson(ownKey, targetKey, "removal"))
    ) {
      respond(cb, { error: "Cannot kick yourself" });
      return;
    }

    if (reachesTheOwner(guard, [targetKey])) {
      respond(cb, { error: OWNER_REMOVAL_ERROR });
      return;
    }

    if (isSuperAdminClient(guard.room.getClient(normalizedTargetId))) {
      Logger.warn(`Admin ${guard.adminId} attempted to kick super admin ${normalizedTargetId} in room ${guard.room.id}`);
      respond(cb, { error: SUPER_ADMIN_REMOVAL_ERROR });
      return;
    }

    const reason = "Removed by host";
    const isHere = guard.room.getClient(normalizedTargetId) !== undefined;
    const kicked =
      keepOut && isHere && targetKey !== undefined
        ? blockUserKey(guard.room, targetKey, { reason, kickPresent: true, io, state }).kickedUserIds
        : kickClient(guard.room, normalizedTargetId, reason, { io, state });
    if (kicked.length === 0) {
      respond(cb, { error: "User not found" });
      return;
    }
    if (keepOut) emitPendingUsersSnapshot(guard.room);

    Logger.warn(`Admin ${guard.adminId} kicked ${normalizedTargetId} in room ${guard.room.id}`);
    respond(cb, { success: true });
  });

  onHostAction("closeRemoteProducer", ({ producerId }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const normalizedProducerId = normalizeProducerId(producerId);
    if (!normalizedProducerId) {
      respond(cb, { error: "Invalid producer ID" });
      return;
    }

    const result = closeProducerById(io, state, guard.room, normalizedProducerId);
    if (!result.closed) {
      respond(cb, { error: "Producer not found" });
      return;
    }

    respond(cb, {
      success: true,
      userId: result.userId,
      kind: result.kind,
      type: result.type,
    });
  });

  onHostAction(
    "admin:closeUserMedia",
    (
      data: {
        userId: string;
        kinds?: MediaKind[];
        types?: ProducerType[];
        reason?: string;
      },
      cb?: AdminAck,
    ) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }

      const targetId = normalizeUserId(data?.userId);
      if (!targetId) {
        respond(cb, { error: "Invalid user ID" });
        return;
      }

      const kinds = parseKinds(data?.kinds);
      if (kinds === null) {
        respond(cb, { error: "Invalid media kinds" });
        return;
      }

      const types = parseTypes(data?.types);
      if (types === null) {
        respond(cb, { error: "Invalid media types" });
        return;
      }

      const reason =
        typeof data?.reason === "string" && data.reason.trim()
          ? normalizePlainText(data.reason, {
              maxLength: MAX_ADMIN_REASON_LENGTH,
              fallback: "Host moderation action",
            })
          : "Host moderation action";

      const result = closeClientProducers({
        io,
        state,
        room: guard.room,
        userId: targetId,
        selector: {
          kinds,
          types,
        },
        reason,
      });

      respond(cb, {
        success: true,
        userId: targetId,
        affectedProducers: result.closedCount,
        producers: result.closedProducers,
      });
    },
  );

  onHostAction("admin:muteUser", ({ userId: targetId }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const normalizedTargetId = normalizeUserId(targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }

    const result = closeClientProducers({
      io,
      state,
      room: guard.room,
      userId: normalizedTargetId,
      selector: { kinds: ["audio"] },
      reason: "Muted by host",
    });

    respond(cb, {
      success: true,
      userId: normalizedTargetId,
      affectedProducers: result.closedCount,
      producers: result.closedProducers,
    });
  });

  onHostAction("admin:closeUserVideo", ({ userId: targetId }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const normalizedTargetId = normalizeUserId(targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }

    const result = closeClientProducers({
      io,
      state,
      room: guard.room,
      userId: normalizedTargetId,
      selector: { kinds: ["video"], types: ["webcam"] },
      reason: "Camera turned off by host",
    });

    respond(cb, {
      success: true,
      userId: normalizedTargetId,
      affectedProducers: result.closedCount,
      producers: result.closedProducers,
    });
  });

  onHostAction("admin:stopUserScreenShare", ({ userId: targetId }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const normalizedTargetId = normalizeUserId(targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }

    const result = closeClientProducers({
      io,
      state,
      room: guard.room,
      userId: normalizedTargetId,
      selector: { types: ["screen"] },
      reason: "Screen share stopped by host",
    });

    respond(cb, {
      success: true,
      userId: normalizedTargetId,
      affectedProducers: result.closedCount,
      producers: result.closedProducers,
    });
  });

  onHostAction("muteAll", (input: unknown, maybeCb?: (data: unknown) => void) => {
    const callback =
      typeof input === "function" ? (input as (data: unknown) => void) : maybeCb;
    const data = typeof input === "function" ? {} : input;
    if (!callback) return;

    const guard = ensureAdminRoom(context, { bulk: true });
    if ("error" in guard) {
      respond(callback, guard);
      return;
    }

    const bulkOptions = toBulkMediaOptions(data);
    const result = performBulkMediaClosure({
      context,
      selector: { kinds: ["audio"] },
      reason: "Muted by host",
      includeAdmins: bulkOptions.includeAdmins,
      includeAttendees: bulkOptions.includeAttendees,
    });

    respond(callback, {
      success: true,
      count: result.affectedUsers,
      affectedProducers: result.affectedProducers,
      users: result.users,
    });
  });

  onHostAction("closeAllVideo", (input: unknown, maybeCb?: (data: unknown) => void) => {
    const callback =
      typeof input === "function" ? (input as (data: unknown) => void) : maybeCb;
    const data = typeof input === "function" ? {} : input;
    if (!callback) return;

    const guard = ensureAdminRoom(context, { bulk: true });
    if ("error" in guard) {
      respond(callback, guard);
      return;
    }

    const bulkOptions = toBulkMediaOptions(data);
    const result = performBulkMediaClosure({
      context,
      selector: { kinds: ["video"], types: ["webcam"] },
      reason: "Camera turned off by host",
      includeAdmins: bulkOptions.includeAdmins,
      includeAttendees: bulkOptions.includeAttendees,
    });

    respond(callback, {
      success: true,
      count: result.affectedUsers,
      affectedProducers: result.affectedProducers,
      users: result.users,
    });
  });

  onHostAction("admin:stopAllScreenShare", (input: unknown, maybeCb?: (data: unknown) => void) => {
    const callback =
      typeof input === "function" ? (input as (data: unknown) => void) : maybeCb;
    const data = typeof input === "function" ? {} : input;
    if (!callback) return;

    const guard = ensureAdminRoom(context, { bulk: true });
    if ("error" in guard) {
      respond(callback, guard);
      return;
    }

    const bulkOptions = toBulkMediaOptions(data);
    const result = performBulkMediaClosure({
      context,
      selector: { types: ["screen"] },
      reason: "Screen share stopped by host",
      includeAdmins: bulkOptions.includeAdmins,
      includeAttendees: bulkOptions.includeAttendees,
    });

    respond(callback, {
      success: true,
      count: result.affectedUsers,
      affectedProducers: result.affectedProducers,
      users: result.users,
    });
  });

  onHostAction("promoteHost", ({ userId: targetId }: { userId: string }, cb?: AdminAck) => {
    if (!takeToken(socket, "admin:action", RATE_LIMITS.adminAction)) {
      respond(cb, { error: "Too many admin requests; please retry shortly" });
      return;
    }
    if (!context.currentRoom || !context.currentClient) {
      respond(cb, { error: "Room not found" });
      return;
    }

    const currentRoom = context.currentRoom;
    const isActiveAdmin =
      context.currentClient instanceof Admin && !context.currentClient.isObserver;
    if (!isActiveAdmin) {
      respond(cb, { error: "Only hosts can promote another host." });
      return;
    }

    const normalizedTargetId = normalizeUserId(targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }

    const targetClient = currentRoom.getClient(normalizedTargetId);
    if (!targetClient) {
      respond(cb, { error: "User not found" });
      return;
    }
    if (targetClient.isWebinarAttendee) {
      respond(cb, { error: "User cannot be promoted to host." });
      return;
    }

    const targetUserKey = currentRoom.userKeysById.get(normalizedTargetId);
    if (!targetUserKey) {
      respond(cb, { error: "User identity not found" });
      return;
    }

    if (!applyHostGrant(currentRoom, { userKey: targetUserKey, basis: "promoted" })) {
      respond(cb, { error: "Failed to promote user" });
      return;
    }

    Logger.info(
      `Host privileges granted in room ${currentRoom.id}: ${context.currentClient.id} -> ${normalizedTargetId}`,
    );
    respond(cb, {
      success: true,
      hostUserId: currentRoom.getHostUserId() ?? null,
      hostUserIds: currentRoom.getAdminUserIds(),
      promotedUserId: normalizedTargetId,
      promotedUserKey: currentRoom.publicUserKey(targetUserKey),
    });
  });

  onHostAction("demoteHost", ({ userId: targetId }: { userId: string }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    const { room, adminId } = guard;
    const normalizedTargetId = normalizeUserId(targetId);
    const target = normalizedTargetId ? room.getClient(normalizedTargetId) : undefined;
    const targetKey = target && room.userKeysById.get(target.id);
    if (!target || !targetKey) {
      respond(cb, { error: "User not found" });
      return;
    }
    const ownKey = room.userKeysById.get(adminId);
    if (ownKey !== undefined && room.isSamePerson(ownKey, targetKey, "rights")) {
      respond(cb, { error: "You can't take host away from yourself." });
      return;
    }
    if (room.isInCharge(targetKey) || isSuperAdminClient(target)) {
      respond(cb, { error: OWNER_DEMOTION_ERROR });
      return;
    }

    takeHostAway(room, targetKey);
    Logger.info(`Host privileges taken away in room ${room.id}: ${adminId} -> ${target.id}`);
    respond(cb, { success: true, hostUserIds: room.getAdminUserIds() });
  });

  onHostAction("admin:transferHost", ({ userId: targetId }: { userId: string }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const currentRoom = guard.room;
    const normalizedTargetId = normalizeUserId(targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }
    const targetClient = currentRoom.getClient(normalizedTargetId);
    if (!targetClient) {
      respond(cb, { error: "User not found" });
      return;
    }
    if (targetClient.isWebinarAttendee) {
      respond(cb, { error: "User cannot become host" });
      return;
    }

    const targetUserKey = currentRoom.userKeysById.get(normalizedTargetId);
    if (!targetUserKey) {
      respond(cb, { error: "User identity not found" });
      return;
    }

    if (currentRoom.keyInCharge !== null && !answersToNobody(guard)) {
      respond(cb, { error: OWNER_TRANSFER_ERROR });
      return;
    }

    if (
      !applyHostGrant(currentRoom, { userKey: targetUserKey, basis: "promoted", primary: true })
    ) {
      respond(cb, { error: "Failed to promote user" });
      return;
    }

    respond(cb, {
      success: true,
      hostUserId: currentRoom.getHostUserId(),
      hostUserIds: currentRoom.getAdminUserIds(),
      transferredTo: normalizedTargetId,
    });
  });

  // Listing other meetings is for verified super admins (operators); a room
  // admin, which anyone can become by creating a room, sees only their own.
  const canSeeOtherRooms = () =>
    getSocketAuthUser(socket)?.isSuperAdmin === true;

  onHostAction("getRooms", (cb?: AdminAck) => {
    const clientId = resolveClientId(context);
    const ownRoom = context.currentRoom;
    const roomList = Array.from(state.rooms.values())
      .filter((room) =>
        canSeeOtherRooms() ? room.clientId === clientId : room === ownRoom,
      )
      .map((room) => ({
        id: room.id,
        userCount:
          room.getMeetingParticipantCount() + room.getWebinarAttendeeCount(),
      }));
    respond(cb, { rooms: roomList });
  });

  onHostAction("admin:getRoomsDetailed", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const clientId = guard.room.clientId;
    const rooms = canSeeOtherRooms()
      ? Array.from(state.rooms.values())
          .filter((room) => room.clientId === clientId)
          .map((room) => toRoomSnapshot(room))
      : [toRoomSnapshot(guard.room)];
    respond(cb, { rooms });
  });

  onHostAction("admin:getRoomState", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    respond(cb, { room: toRoomSnapshot(guard.room) });
  });

  onHostAction("admin:getParticipants", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    respond(cb, {
      participants: toRoomSnapshot(guard.room).participants,
      roomId: guard.room.id,
    });
  });

  onHostAction("admin:getPendingUsers", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    respond(cb, {
      roomId: guard.room.id,
      users: toPendingUserSnapshots(guard.room),
    });
  });

  onHostAction("admin:getAccessLists", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    respond(cb, {
      roomId: guard.room.id,
      access: toRoomSnapshot(guard.room).access,
    });
  });

  onHostAction(
    "admin:allowUsers",
    (
      data: {
        userKeys?: string[] | string;
        allowWhenLocked?: boolean;
      },
      cb?: AdminAck,
    ) => {
      const guard = ensureAdminRoom(context, { bulk: true });
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }

      const userKeys = resolveUserKeys(guard.room, data?.userKeys);
      if (userKeys === null) {
        respond(cb, { error: "Invalid user key list" });
        return;
      }
      if (userKeys.length === 0) {
        respond(cb, { error: "At least one user key is required" });
        return;
      }

      const outcome = allowUserKeys(guard.room, userKeys, {
        allowWhenLocked: data?.allowWhenLocked !== false,
      });
      if (!outcome.ok) {
        respond(cb, {
          ...decisionRecordFull("admit"),
          allowed: [],
          refused: outcome.refused,
          admitted: [],
          access: toRoomSnapshot(guard.room).access,
        });
        return;
      }
      const { allowed, refused, admitted } = outcome;

      emitPendingUsersSnapshot(guard.room);

      respond(cb, {
        ...(allowed.length === 0
          ? { success: false, error: NO_ONE_ADMITTED_ERROR }
          : { success: true }),
        allowed,
        refused,
        admitted,
        access: toRoomSnapshot(guard.room).access,
      });
    },
  );

  onHostAction("admin:createAdmission", (_data: unknown, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    respond(cb, { success: true, ...guard.room.createAdmission() });
  });

  onHostAction(
    "admin:blockUsers",
    (
      data: {
        userKeys?: string[] | string;
        kickPresent?: boolean;
        reason?: string;
      },
      cb?: AdminAck,
    ) => {
      const guard = ensureAdminRoom(context, { bulk: true });
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }

      const userKeys = resolveUserKeys(guard.room, data?.userKeys);
      if (userKeys === null) {
        respond(cb, { error: "Invalid user key list" });
        return;
      }
      if (userKeys.length === 0) {
        respond(cb, { error: "At least one user key is required" });
        return;
      }

      if (reachesTheOwner(guard, userKeys)) {
        respond(cb, { error: OWNER_REMOVAL_ERROR });
        return;
      }

      const kickPresent = data?.kickPresent !== false;
      if (includesSuperAdminUserKey(guard.room, userKeys)) {
        Logger.warn(`Admin ${guard.adminId} attempted to block a super admin in room ${guard.room.id}`);
        respond(cb, { error: SUPER_ADMIN_REMOVAL_ERROR });
        return;
      }
      const reason =
        typeof data?.reason === "string" && data.reason.trim()
          ? normalizePlainText(data.reason, {
              maxLength: MAX_ADMIN_REASON_LENGTH,
              fallback: "Blocked by host",
            })
          : "Blocked by host";
      const kickedUserIds = new Set<string>();
      const rejectedPending: string[] = [];

      for (const userKey of userKeys) {
        const result = blockUserKey(guard.room, userKey, {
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
      ensureHost(io, state, guard.room);

      emitPendingUsersSnapshot(guard.room);

      Logger.warn(`Admin ${guard.adminId} blocked ${userKeys.map(guard.room.publicUserKey).join(", ")} in room ${guard.room.id}; kicked ${Array.from(kickedUserIds).join(", ") || "none"}`);

      respond(cb, {
        success: true,
        blocked: userKeys.map(guard.room.publicUserKey),
        rejectedPending,
        kickedUserIds: Array.from(kickedUserIds.values()),
        access: toRoomSnapshot(guard.room).access,
      });
    },
  );

  onHostAction(
    "admin:unblockUsers",
    (
      data: {
        userKeys?: string[] | string;
      },
      cb?: AdminAck,
    ) => {
      const guard = ensureAdminRoom(context, { bulk: true });
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }

      const userKeys = resolveUserKeys(guard.room, data?.userKeys);
      if (userKeys === null) {
        respond(cb, { error: "Invalid user key list" });
        return;
      }
      if (userKeys.length === 0) {
        respond(cb, { error: "At least one user key is required" });
        return;
      }

      for (const userKey of userKeys) {
        guard.room.unblockUser(userKey);
      }
      emitPendingUsersSnapshot(guard.room);

      respond(cb, {
        success: true,
        unblocked: userKeys.map(guard.room.publicUserKey),
        access: toRoomSnapshot(guard.room).access,
      });
    },
  );

  onHostAction(
    "admin:revokeAllowedUsers",
    (
      data: {
        userKeys?: string[] | string;
        revokeLocked?: boolean;
      },
      cb?: AdminAck,
    ) => {
      const guard = ensureAdminRoom(context, { bulk: true });
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }

      const userKeys = resolveUserKeys(guard.room, data?.userKeys);
      if (userKeys === null) {
        respond(cb, { error: "Invalid user key list" });
        return;
      }
      if (userKeys.length === 0) {
        respond(cb, { error: "At least one user key is required" });
        return;
      }

      if (reachesTheOwner(guard, userKeys)) {
        respond(cb, { error: OWNER_REMOVAL_ERROR });
        return;
      }

      const revokeLocked = data?.revokeLocked !== false;
      for (const userKey of userKeys) {
        guard.room.revokeAllowedUser(userKey);
        if (revokeLocked) {
          guard.room.revokeLockedAllowedUser(userKey);
        }
      }

      respond(cb, {
        success: true,
        revoked: userKeys.map(guard.room.publicUserKey),
        access: toRoomSnapshot(guard.room).access,
      });
    },
  );

  onHostAction(
    "redirectUser",
    ({ userId: targetId, newRoomId }: RedirectData, cb?: AdminAck) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }

      const normalizedTargetId = normalizeUserId(targetId);
      const normalizedRoomId = normalizeRoomId(newRoomId);
      if (!normalizedTargetId) {
        respond(cb, { error: "Invalid user ID" });
        return;
      }
      if (!normalizedRoomId) {
        respond(cb, { error: "Invalid target room ID" });
        return;
      }
      if (reachesTheOwner(guard, [guard.room.userKeysById.get(normalizedTargetId)])) {
        respond(cb, { error: OWNER_REMOVAL_ERROR });
        return;
      }
      const targetClient = guard.room.getClient(normalizedTargetId);
      if (targetClient) {
        Logger.info(`Admin redirecting user ${targetClient.id} to ${normalizedRoomId}`);
        targetClient.socket.emit("redirect", {
          roomId: guard.room.id,
          userId: targetClient.id,
          newRoomId: normalizedRoomId,
        });
        respond(cb, { success: true });
      } else {
        respond(cb, { error: "User not found" });
      }
    },
  );

  onHostAction("admitUser", ({ userId: targetId }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const normalizedTargetId = resolveUserKey(guard.room, targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }

    const outcome = admitWaitingGuest(guard.room, normalizedTargetId);
    if (!outcome.ok) {
      respond(cb, decisionRecordFull("admit"));
    } else if (outcome.admitted.length > 0) {
      Logger.info(`Admin admitted ${outcome.admitted.map(guard.room.publicUserKey).join(", ")} to room ${options.roomId}`);
      respond(cb, { success: true });
    } else {
      respond(cb, { error: WAITING_REQUEST_GONE_ERROR });
    }
  });

  onHostAction("rejectUser", ({ userId: targetId }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const normalizedTargetId = resolveUserKey(guard.room, targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }

    const ownKey = guard.room.userKeysById.get(guard.adminId);
    if (ownKey !== undefined && guard.room.isSamePerson(ownKey, normalizedTargetId, "removal")) {
      respond(cb, { error: "Cannot turn yourself away" });
      return;
    }
    const rejected = rejectWaitingGuest(guard.room, normalizedTargetId, guard.adminId);
    if (rejected.length > 0) {
      Logger.info(
        `Admin rejected ${rejected.map(guard.room.publicUserKey).join(", ")} from room ${options.roomId}`,
      );
      respond(cb, { success: true });
    } else {
      respond(cb, { error: WAITING_REQUEST_GONE_ERROR });
    }
  });

  onHostAction("admin:admitAllPending", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context, { bulk: true });
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const outcome = admitAllPendingUsers(guard.room);
    if (!outcome.ok) {
      respond(cb, decisionRecordFull("admit"));
      return;
    }
    emitPendingUsersSnapshot(guard.room);

    respond(cb, {
      success: true,
      admittedCount: outcome.users.length,
      users: outcome.users,
    });
  });

  onHostAction("admin:rejectAllPending", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context, { bulk: true });
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const rejected = rejectAllPendingUsers(guard.room, {
      decidedBy: guard.adminId,
      sparing: guard.room.userKeysById.get(guard.adminId),
    });
    emitPendingUsersSnapshot(guard.room);

    respond(cb, {
      success: true,
      rejectedCount: rejected.length,
      users: rejected,
    });
  });

  onHostAction("lockRoom", ({ locked }: { locked: boolean }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const update = applyRoomPolicyUpdate(io, state, guard.room, { locked });
    Logger.info(`Room ${guard.room.id} ${locked ? "locked" : "unlocked"} by admin`);

    respond(cb, {
      success: true,
      locked: guard.room.isLocked,
      changed: update.changed,
    });
  });

  onHostAction("setNoGuests", ({ noGuests }: { noGuests: boolean }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const update = applyRoomPolicyUpdate(io, state, guard.room, { noGuests });
    Logger.info(
      `Room ${guard.room.id} ${noGuests ? "blocking" : "allowing"} guests`,
    );

    respond(cb, {
      success: true,
      noGuests: guard.room.noGuests,
      changed: update.changed,
    });
  });

  onHostAction("lockChat", ({ locked }: { locked: boolean }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const update = applyRoomPolicyUpdate(io, state, guard.room, {
      chatLocked: locked,
    });
    Logger.info(`Chat in room ${guard.room.id} ${locked ? "locked" : "unlocked"} by admin`);

    respond(cb, {
      success: true,
      locked: guard.room.isChatLocked,
      changed: update.changed,
    });
  });

  onHostAction("getRoomLockStatus", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    respond(cb, { locked: guard.room.isLocked });
  });

  onHostAction("getChatLockStatus", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    respond(cb, { locked: guard.room.isChatLocked });
  });

  onHostAction("setTtsDisabled", ({ disabled }: { disabled: boolean }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const update = applyRoomPolicyUpdate(io, state, guard.room, {
      ttsDisabled: disabled,
    });
    Logger.info(
      `Room ${guard.room.id} TTS ${disabled ? "disabled" : "enabled"} by admin`,
    );

    respond(cb, {
      success: true,
      disabled: guard.room.isTtsDisabled,
      changed: update.changed,
    });
  });

  onHostAction("getTtsDisabledStatus", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    respond(cb, { disabled: guard.room.isTtsDisabled });
  });

  onHostAction("setDmEnabled", ({ enabled }: { enabled: boolean }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    if (typeof enabled !== "boolean") {
      respond(cb, { error: "Invalid DM state" });
      return;
    }

    const update = applyRoomPolicyUpdate(io, state, guard.room, {
      dmEnabled: enabled,
    });
    Logger.info(
      `Room ${guard.room.id} direct messages ${enabled ? "enabled" : "disabled"} by admin`,
    );

    respond(cb, {
      success: true,
      enabled: guard.room.isDmEnabled,
      changed: update.changed,
    });
  });

  onHostAction(
    "setImageAttachmentsEnabled",
    ({ enabled }: { enabled: boolean }, cb?: AdminAck) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }
      if (typeof enabled !== "boolean") {
        respond(cb, { error: "Invalid image attachment state" });
        return;
      }
      applyRoomPolicyUpdate(io, state, guard.room, {
        imageAttachmentsEnabled: enabled,
      });
      respond(cb, {
        success: true,
        enabled: guard.room.areImageAttachmentsEnabled,
      });
    },
  );

  onHostAction("getDmEnabledStatus", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    respond(cb, { enabled: guard.room.isDmEnabled });
  });

  onHostAction("setReactionsDisabled", ({ disabled }: { disabled: boolean }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const update = applyRoomPolicyUpdate(io, state, guard.room, {
      reactionsDisabled: disabled,
    });
    Logger.info(
      `Room ${guard.room.id} reactions ${disabled ? "disabled" : "enabled"} by admin`,
    );

    respond(cb, {
      success: true,
      disabled: guard.room.isReactionsDisabled,
      changed: update.changed,
    });
  });

  onHostAction("getReactionsDisabledStatus", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    respond(cb, { disabled: guard.room.isReactionsDisabled });
  });

  onHostAction(
    "setParticipantMediaPermissions",
    (
      data: { unmuteAllowed?: boolean; videoAllowed?: boolean; screenShareAllowed?: boolean },
      cb?: AdminAck,
    ) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }
      const unmuteAllowed =
        typeof data?.unmuteAllowed === "boolean"
          ? data.unmuteAllowed
          : undefined;
      const videoAllowed =
        typeof data?.videoAllowed === "boolean" ? data.videoAllowed : undefined;
      const screenShareAllowed =
        typeof data?.screenShareAllowed === "boolean" ? data.screenShareAllowed : undefined;
      if ([unmuteAllowed, videoAllowed, screenShareAllowed].every((each) => each === undefined)) {
        respond(cb, { error: "Invalid participant media permissions" });
        return;
      }

      const update = applyRoomPolicyUpdate(io, state, guard.room, {
        participantUnmuteAllowed: unmuteAllowed,
        participantVideoAllowed: videoAllowed,
        participantScreenShareAllowed: screenShareAllowed,
      });
      respond(cb, {
        success: true,
        changed: update.changed,
        unmuteAllowed: guard.room.isParticipantUnmuteAllowed,
        videoAllowed: guard.room.isParticipantVideoAllowed,
        screenShareAllowed: guard.room.isParticipantScreenShareAllowed,
      });
    },
  );

  onHostAction(
    "admin:setPolicies",
    (
      data: {
        locked?: boolean;
        noGuests?: boolean;
        chatLocked?: boolean;
        ttsDisabled?: boolean;
        dmEnabled?: boolean;
        imageAttachmentsEnabled?: boolean;
        reactionsDisabled?: boolean;
        participantUnmuteAllowed?: boolean;
        participantVideoAllowed?: boolean;
        participantScreenShareAllowed?: boolean;
      },
      cb?: AdminAck,
    ) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(cb, guard);
        return;
      }

      const update = applyRoomPolicyUpdate(io, state, guard.room, {
        locked:
          typeof data?.locked === "boolean" ? data.locked : undefined,
        noGuests:
          typeof data?.noGuests === "boolean" ? data.noGuests : undefined,
        chatLocked:
          typeof data?.chatLocked === "boolean" ? data.chatLocked : undefined,
        ttsDisabled:
          typeof data?.ttsDisabled === "boolean" ? data.ttsDisabled : undefined,
        dmEnabled:
          typeof data?.dmEnabled === "boolean" ? data.dmEnabled : undefined,
        imageAttachmentsEnabled:
          typeof data?.imageAttachmentsEnabled === "boolean"
            ? data.imageAttachmentsEnabled
            : undefined,
        reactionsDisabled:
          typeof data?.reactionsDisabled === "boolean" ? data.reactionsDisabled : undefined,
        participantUnmuteAllowed:
          typeof data?.participantUnmuteAllowed === "boolean"
            ? data.participantUnmuteAllowed
            : undefined,
        participantVideoAllowed:
          typeof data?.participantVideoAllowed === "boolean"
            ? data.participantVideoAllowed
            : undefined,
        participantScreenShareAllowed:
          typeof data?.participantScreenShareAllowed === "boolean"
            ? data.participantScreenShareAllowed
            : undefined,
      });

      respond(cb, {
        success: true,
        changed: update.changed,
        policies: {
          locked: guard.room.isLocked,
          noGuests: guard.room.noGuests,
          chatLocked: guard.room.isChatLocked,
          ttsDisabled: guard.room.isTtsDisabled,
          dmEnabled: guard.room.isDmEnabled,
          imageAttachmentsEnabled: guard.room.areImageAttachmentsEnabled,
          reactionsDisabled: guard.room.isReactionsDisabled,
          participantUnmuteAllowed: guard.room.isParticipantUnmuteAllowed,
          participantVideoAllowed: guard.room.isParticipantVideoAllowed,
          participantScreenShareAllowed: guard.room.isParticipantScreenShareAllowed,
        },
      });
    },
  );

  onHostAction("admin:clearRaisedHands", (cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const clearedCount = clearAllRaisedHands(io, guard.room);
    respond(cb, { success: true, clearedCount });
  });

  onHostAction("admin:broadcastNotice", (data: { message?: string; level?: string }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }

    const message = normalizePlainText(data?.message, {
      maxLength: MAX_ADMIN_NOTICE_LENGTH,
    });
    if (!message) {
      respond(cb, { error: "Message is required" });
      return;
    }

    const level =
      data?.level === "warning" || data?.level === "error" ? data.level : "info";

    io.to(guard.room.channelId).emit("adminNotice", {
      roomId: guard.room.id,
      message,
      level,
      timestamp: Date.now(),
      senderUserId: guard.adminId,
    });

    respond(cb, { success: true });
  });

  const endRoom = (
    data: {
      message?: string;
      delayMs?: number;
    },
    cb: EndRoomAck,
  ): void => {
    const guard = ensureAdminRoom(context, { bulk: true });
    if ("error" in guard) {
      respond(cb, { success: false, error: guard.error });
      return;
    }

    const delayMs = parseEndRoomDelay(data?.delayMs);
    endRoomForEveryone(io, state, guard.room, {
      message: parseEndRoomMessage(data?.message),
      endedBy: guard.adminId,
      closeAfterMs: Math.max(delayMs, LEAVE_ON_THEIR_OWN_MS),
    });

    respond(cb, {
      success: true,
      roomId: guard.room.id,
      delayMs,
    });
  };

  onHostAction(
    "admin:endRoom",
    (
      data: {
        message?: string;
        delayMs?: number;
      },
      cb: EndRoomAck,
    ) => {
      endRoom(data, cb);
    },
  );

  onHostAction(
    "admin:closeRoom",
    (
      data: {
        message?: string;
        delayMs?: number;
      },
      cb: EndRoomAck,
    ) => {
      endRoom(data, cb);
    },
  );

  onHostAction("admin:muteUserAudio", ({ userId: targetId }, cb?: AdminAck) => {
    const guard = ensureAdminRoom(context);
    if ("error" in guard) {
      respond(cb, guard);
      return;
    }
    const normalizedTargetId = normalizeUserId(targetId);
    if (!normalizedTargetId) {
      respond(cb, { error: "Invalid user ID" });
      return;
    }

    const result = closeProducerForMediaKey({
      io,
      state,
      room: guard.room,
      userId: normalizedTargetId,
      mediaKey: "audio-webcam",
      reason: "Muted by host",
    });

    respond(cb, { success: true, closed: result.closed, producerId: result.producerId });
  });
};
