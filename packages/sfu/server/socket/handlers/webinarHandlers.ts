import { Admin } from "../../../config/classes/Admin.js";
import type {
  WebinarConfigSnapshot,
  WebinarLinkResponse,
  WebinarUpdateRequest,
} from "../../../types.js";
import {
  emitWebinarAttendeeCountChanged,
  emitWebinarConfigChanged,
  getWebinarConfigSnapshot,
  getWebinarLinkResponse,
} from "../../webinarNotifications.js";
import {
  assertWebinarUpdateFits,
  clearWebinarLinkSlug,
  getOrCreateWebinarRoomConfig,
  hashWebinarInviteCode,
  holdWebinarLinkSlug,
  rotateWebinarLinkSlug,
  setCustomWebinarLinkSlug,
  setWebinarInviteCodeHash,
  updateWebinarRoomConfig,
  WEBINAR_LINK_IN_USE,
} from "../../webinar.js";
import type { Room } from "../../../config/classes/Room.js";
import { forgetLostSeat, type ConnectionContext } from "../context.js";
import { RATE_LIMITS, takeToken } from "../rateLimit.js";
import { respond } from "./ack.js";
import { getRoomChannelId, saveBeforePublishing } from "../../rooms.js";
import { notifyRoomConfig, saveLiveWebinarCode, saveLiveWebinarMode } from "../../scheduledWebinarScheduler.js";
import { putOutAudienceOfStoppedWebinar } from "../../webinarAudience.js";
import { STORE_UNAVAILABLE_MESSAGE } from "../../http/controlPlaneReplies.js";
import { Logger } from "../../../utilities/loggers.js";
import { webinarBySlug } from "../../controlPlane/webinarCommands.js";

const MAX_INVITE_CODE_LENGTH = 256;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

const normalizeInviteCode = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (
    !normalized ||
    normalized.length > MAX_INVITE_CODE_LENGTH ||
    CONTROL_CHARACTER_PATTERN.test(normalized)
  ) {
    return null;
  }
  return normalized;
};

const adminRoomOf = (
  context: ConnectionContext,
): { room: Room } | { error: string } => {
  forgetLostSeat(context);
  if (!context.currentRoom || !context.currentClient) {
    return { error: "Not in a room" };
  }

  if (!(context.currentClient instanceof Admin) || context.currentClient.isObserver) {
    return { error: "Only admins can manage webinar settings" };
  }

  return { room: context.currentRoom };
};

const ensureAdminRoom = (
  context: ConnectionContext,
): { room: Room } | { error: string } => {
  const seat = adminRoomOf(context);
  if ("error" in seat) return seat;

  if (!takeToken(context.socket, "webinar:admin", RATE_LIMITS.adminAction)) {
    return { error: "Too many admin requests; please retry shortly" };
  }

  return seat;
};

const stillAdminOf = (
  context: ConnectionContext,
  room: Room,
): { room: Room } | { error: string } => {
  const seat = adminRoomOf(context);
  if ("error" in seat) return seat;
  return seat.room === room ? seat : { error: "Not in a room" };
};

export const registerWebinarHandlers = (context: ConnectionContext): void => {
  const { socket, io, state } = context;

  const saveCode = async (room: Room, inviteCodeHash: string | null): Promise<string | null> => {
    const notify = notifyRoomConfig(state, () => io);
    const webinarConfig = getOrCreateWebinarRoomConfig(state.webinarConfigs, room.channelId);
    const { scheduledWebinarId } = webinarConfig;
    if (scheduledWebinarId) {
      const saved = await saveLiveWebinarCode(state, scheduledWebinarId, inviteCodeHash, notify).catch(
        (error: unknown) => {
          Logger.error(`[Webinar] Could not save the code of ${scheduledWebinarId}`, error);
          return null;
        },
      );
      return saved?.ok ? null : saved?.message ?? STORE_UNAVAILABLE_MESSAGE;
    }
    const isSaved = await saveBeforePublishing(state, room, { webinarInviteCodeHash: inviteCodeHash }, () => {
      if (webinarConfig.scheduledWebinarId) return;
      if (setWebinarInviteCodeHash(webinarConfig, inviteCodeHash)) notify(room.channelId);
    });
    if (!isSaved) return STORE_UNAVAILABLE_MESSAGE;
    return webinarConfig.scheduledWebinarId ? saveCode(room, inviteCodeHash) : null;
  };

  const saveMode = async (room: Room, isOn: boolean): Promise<string | null> => {
    const scheduledWebinarId = state.webinarConfigs.get(room.channelId)?.scheduledWebinarId;
    if (!scheduledWebinarId) return null;
    const notify = notifyRoomConfig(state, () => io);
    const saved = await saveLiveWebinarMode(state, scheduledWebinarId, isOn, notify).catch((error: unknown) => {
      Logger.error(`[Webinar] Could not save the mode of ${scheduledWebinarId}`, error);
      return null;
    });
    return saved?.ok ? null : saved?.message ?? STORE_UNAVAILABLE_MESSAGE;
  };

  const turnOff = (room: Room, turnedOffBy: string): void => {
    const config = getOrCreateWebinarRoomConfig(state.webinarConfigs, room.channelId);
    const changed = updateWebinarRoomConfig(config, { enabled: false });
    putOutAudienceOfStoppedWebinar(io, state, room, turnedOffBy);
    if (!changed) return;
    emitWebinarConfigChanged(io, state, room);
    emitWebinarAttendeeCountChanged(io, state, room);
  };

  socket.on(
    "webinar:getConfig",
    (
      callback: (
        response: WebinarConfigSnapshot | { error: string },
      ) => void,
    ) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(callback, guard);
        return;
      }

      respond(callback, getWebinarConfigSnapshot(state, context.currentRoom!));
    },
  );

  socket.on(
    "webinar:updateConfig",
    async (
      data: WebinarUpdateRequest,
      callback: (
        response:
          | { success: boolean; config: WebinarConfigSnapshot }
          | { error: string },
      ) => void,
    ) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(callback, guard);
        return;
      }

      let releaseLinkSlug: (() => void) | undefined;
      try {
        const update = { ...(data ?? {}) };
        if (Object.prototype.hasOwnProperty.call(update, "inviteCode")) {
          if (
            typeof update.inviteCode === "string" &&
            update.inviteCode.trim()
          ) {
            const normalizedInviteCode = normalizeInviteCode(update.inviteCode);
            if (!normalizedInviteCode) {
              respond(callback, { error: "Invalid invite code" });
              return;
            }
            update.inviteCode = normalizedInviteCode;
          } else {
            update.inviteCode = null;
          }
        }
        const disablingWebinar = update.enabled === false;
        const requestedLinkSlug =
          !disablingWebinar && typeof update.linkSlug === "string"
            ? update.linkSlug.trim()
            : "";
        const reservedBy = requestedLinkSlug
          ? await state.controlPlane.read(webinarBySlug(requestedLinkSlug))
          : null;
        const seat = stillAdminOf(context, guard.room);
        if ("error" in seat) {
          respond(callback, seat);
          return;
        }
        const room = seat.room;
        if (reservedBy && getRoomChannelId(reservedBy.clientId, reservedBy.roomId) !== room.channelId) {
          throw new Error(WEBINAR_LINK_IN_USE);
        }
        assertWebinarUpdateFits({
          update,
          linkSlug: requestedLinkSlug,
          webinarLinks: state.webinarLinks,
          channelId: room.channelId,
        });
        if (disablingWebinar) turnOff(room, context.currentClient!.id);
        if (typeof update.enabled === "boolean") {
          const error = await saveMode(room, update.enabled);
          if (error) {
            respond(callback, { error });
            return;
          }
          const after = stillAdminOf(context, room);
          if ("error" in after) {
            respond(callback, after);
            return;
          }
        }
        if (update.inviteCode !== undefined) {
          if (requestedLinkSlug) {
            releaseLinkSlug = holdWebinarLinkSlug({
              webinarConfig: getOrCreateWebinarRoomConfig(state.webinarConfigs, room.channelId),
              webinarLinks: state.webinarLinks,
              room,
              slug: requestedLinkSlug,
            });
          }
          const error = await saveCode(
            room,
            update.inviteCode ? hashWebinarInviteCode(update.inviteCode) : null,
          );
          if (error) {
            respond(callback, { error });
            return;
          }
          delete update.inviteCode;
          const after = stillAdminOf(context, room);
          if ("error" in after) {
            respond(callback, after);
            return;
          }
        }
        const webinarConfig = getOrCreateWebinarRoomConfig(
          state.webinarConfigs,
          room.channelId,
        );
        let changed = updateWebinarRoomConfig(webinarConfig, update);

        if (
          !disablingWebinar &&
          Object.prototype.hasOwnProperty.call(update, "linkSlug")
        ) {
          if (!requestedLinkSlug) {
            const cleared = clearWebinarLinkSlug({
              webinarConfig,
              webinarLinks: state.webinarLinks,
              roomChannelId: room.channelId,
            });
            changed = changed || cleared;
            if (cleared) {
              webinarConfig.linkVersion += 1;
            }
          } else {
            const { changed: slugChanged } = setCustomWebinarLinkSlug({
              webinarConfig,
              webinarLinks: state.webinarLinks,
              room,
              slug: requestedLinkSlug,
            });
            changed = changed || slugChanged;
            if (slugChanged) {
              webinarConfig.linkVersion += 1;
            }
          }
        }

        if (changed) {
          emitWebinarConfigChanged(io, state, room);
          emitWebinarAttendeeCountChanged(io, state, room);
        }

        respond(callback, {
          success: true,
          config: getWebinarConfigSnapshot(state, room),
        });
      } catch (error) {
        respond(callback, { error: (error as Error).message });
      } finally {
        releaseLinkSlug?.();
      }
    },
  );

  socket.on(
    "webinar:rotateLink",
    (
      callback:
        | ((response: WebinarLinkResponse | { error: string }) => void)
        | undefined,
    ) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        if (callback) {
          respond(callback, guard);
        }
        return;
      }

      const room = context.currentRoom!;
      const webinarConfig = getOrCreateWebinarRoomConfig(
        state.webinarConfigs,
        room.channelId,
      );

      rotateWebinarLinkSlug({
        webinarConfig,
        webinarLinks: state.webinarLinks,
        room,
      });
      webinarConfig.linkVersion += 1;
      emitWebinarConfigChanged(io, state, room);

      if (callback) {
        respond(
          callback,
          getWebinarLinkResponse(state, room, {
            linkVersion: webinarConfig.linkVersion,
            publicAccess: webinarConfig.publicAccess,
          }),
        );
      }
    },
  );

  socket.on(
    "webinar:generateLink",
    (
      callback: (
        response: WebinarLinkResponse | { error: string },
      ) => void,
    ) => {
      const guard = ensureAdminRoom(context);
      if ("error" in guard) {
        respond(callback, guard);
        return;
      }

      const room = context.currentRoom!;
      const webinarConfig = getOrCreateWebinarRoomConfig(
        state.webinarConfigs,
        room.channelId,
      );

      if (!webinarConfig.enabled) {
        respond(callback, { error: "Enable webinar mode before generating a link" });
        return;
      }

      respond(
        callback,
        getWebinarLinkResponse(state, room, {
          linkVersion: webinarConfig.linkVersion,
          publicAccess: webinarConfig.publicAccess,
        }),
      );
    },
  );
};
