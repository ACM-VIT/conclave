import { Admin } from "../../../config/classes/Admin.js";
import type {
  WebinarConfigSnapshot,
  WebinarLinkResponse,
  WebinarUpdateRequest,
} from "../../../types.js";
import { getWebinarConfigSnapshot, getWebinarLinkResponse } from "../../webinarNotifications.js";
import {
  assertWebinarUpdateFits,
  clearWebinarLinkSlug,
  getOrCreateWebinarRoomConfig,
  hashWebinarInviteCode,
  holdWebinarLinkSlug,
  rotateWebinarLinkSlug,
  setCustomWebinarLinkSlug,
  setWebinarInviteCodeHash,
  toWebinarConfigSnapshot,
  updateWebinarRoomConfig,
  WEBINAR_LINK_IN_USE,
  type WebinarRoomConfig,
} from "../../webinar.js";
import type { Room } from "../../../config/classes/Room.js";
import { forgetLostSeat, type ConnectionContext } from "../context.js";
import { RATE_LIMITS, takeToken } from "../rateLimit.js";
import { respond } from "./ack.js";
import { getRoomChannelId, saveBeforePublishing } from "../../rooms.js";
import {
  changeWebinarRoom,
  notifyRoomConfig,
  saveLiveWebinarChange,
  type WebinarConfigNotify,
} from "../../scheduledWebinarScheduler.js";
import { closeWebinar, inWebinarTurn, settleWebinarMode } from "../../webinarMode.js";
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

type WebinarChange = {
  isOn: boolean | undefined;
  inviteCodeHash: string | null | undefined;
  link: string | null | undefined;
  settings: Omit<WebinarUpdateRequest, "enabled" | "inviteCode" | "linkSlug">;
};

const ONLY_OFF: WebinarChange = { isOn: false, inviteCodeHash: undefined, link: undefined, settings: {} };

const inviteCodeHashOf = (inviteCode: unknown): string | null => {
  if (typeof inviteCode !== "string" || !inviteCode.trim()) return null;
  const code = normalizeInviteCode(inviteCode);
  if (!code) throw new Error("Invalid invite code");
  return hashWebinarInviteCode(code);
};

const linkOf = (linkSlug: unknown): string | null =>
  (typeof linkSlug === "string" && linkSlug.trim()) || null;

const readWebinarChange = (data: WebinarUpdateRequest): WebinarChange => {
  const { enabled, inviteCode, linkSlug, ...settings } = { ...(data ?? {}) };
  return {
    isOn: typeof enabled === "boolean" ? enabled : undefined,
    inviteCodeHash: inviteCode === undefined ? undefined : inviteCodeHashOf(inviteCode),
    link: linkSlug === undefined || enabled === false ? undefined : linkOf(linkSlug),
    settings,
  };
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

  const applySettings = (room: Room, config: WebinarRoomConfig, { link, settings }: WebinarChange): void => {
    const { webinarLinks } = state;
    if (link !== undefined) {
      const isNewLink = link
        ? setCustomWebinarLinkSlug({ webinarConfig: config, webinarLinks, room, slug: link }).changed
        : clearWebinarLinkSlug({ webinarConfig: config, webinarLinks, roomChannelId: room.channelId });
      if (isNewLink) config.linkVersion += 1;
    }
    updateWebinarRoomConfig(config, settings);
  };

  const isHostOf = (room: Room): boolean => !("error" in stillAdminOf(context, room));

  const commitChange = async (
    room: Room,
    config: WebinarRoomConfig,
    change: WebinarChange,
    notify: WebinarConfigNotify,
  ): Promise<string | null> => {
    const { isOn, inviteCodeHash } = change;
    const { scheduledWebinarId, enabled: wasOn } = config;
    const publish = (apply: () => void) => changeWebinarRoom(state, room.channelId, apply, notify);
    const alongside = () => applySettings(room, config, change);
    if (scheduledWebinarId) {
      if (isOn === undefined && inviteCodeHash === undefined) {
        publish(alongside);
        return null;
      }
      let endClosing: (() => void) | undefined;
      const closeUnlessHost = () => {
        if (isOn && !wasOn && !isHostOf(room)) endClosing = closeWebinar(config);
      };
      const saved = await saveLiveWebinarChange(state, scheduledWebinarId, { isOn, inviteCodeHash }, () => {
        if (isHostOf(room)) alongside();
        else closeUnlessHost();
      }, notify).catch((error: unknown) => {
        Logger.error(`[Webinar] Could not save the settings of ${scheduledWebinarId}`, error);
        closeUnlessHost();
        return null;
      });
      if (endClosing) return commitChange(room, config, ONLY_OFF, notify).finally(endClosing);
      return saved?.ok ? null : saved?.message ?? STORE_UNAVAILABLE_MESSAGE;
    }
    const applyAll = () => {
      if (inviteCodeHash !== undefined) setWebinarInviteCodeHash(config, inviteCodeHash);
      const isHost = isHostOf(room);
      if (isOn === false || (isOn && isHost)) settleWebinarMode(config, isOn);
      if (isHost) alongside();
    };
    if (inviteCodeHash === undefined) {
      publish(applyAll);
      return null;
    }
    let isPublished = false;
    const isSaved = await saveBeforePublishing(state, room, { webinarInviteCodeHash: inviteCodeHash }, () => {
      if (config.scheduledWebinarId) return;
      isPublished = true;
      publish(applyAll);
    });
    if (!isSaved) return STORE_UNAVAILABLE_MESSAGE;
    return isPublished ? null : commitAllowed(room, config, change, notify);
  };

  const commitAllowed: typeof commitChange = async (room, config, change, notify) => {
    const seat = stillAdminOf(context, room);
    if (!("error" in seat)) return commitChange(room, config, change, notify);
    return change.isOn === false ? commitChange(room, config, ONLY_OFF, notify) : seat.error;
  };

  const takeTurn = async (
    room: Room,
    config: WebinarRoomConfig,
    change: WebinarChange,
    notify: WebinarConfigNotify,
  ): Promise<string | null> => {
    const { isOn, link } = change;
    const reservedBy = link ? await state.controlPlane.read(webinarBySlug(link)) : null;
    if (state.webinarConfigs.get(room.channelId) !== config) return "Not in a room";
    const seat = stillAdminOf(context, room);
    if ("error" in seat) return isOn === false ? commitChange(room, config, ONLY_OFF, notify) : seat.error;
    if (reservedBy && getRoomChannelId(reservedBy.clientId, reservedBy.roomId) !== room.channelId) {
      return WEBINAR_LINK_IN_USE;
    }
    const releaseLink = link
      ? holdWebinarLinkSlug({ webinarConfig: config, webinarLinks: state.webinarLinks, room, slug: link })
      : null;
    try {
      return await commitChange(room, config, change, notify);
    } finally {
      releaseLink?.();
    }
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

      const { room } = guard;
      const config = getOrCreateWebinarRoomConfig(state.webinarConfigs, room.channelId);
      const notify = notifyRoomConfig(state, () => io, context.currentClient!.id);
      try {
        const change = readWebinarChange(data);
        assertWebinarUpdateFits({
          update: change.settings,
          linkSlug: change.link ?? "",
          webinarLinks: state.webinarLinks,
          channelId: room.channelId,
        });
        let endClosing: (() => void) | undefined;
        if (change.isOn === false) {
          changeWebinarRoom(state, room.channelId, () => {
            endClosing = closeWebinar(config);
          }, notify);
        }
        const error = await inWebinarTurn(config, () =>
          takeTurn(room, config, change, notify).finally(() => endClosing?.()));
        if (error) {
          respond(callback, { error });
          return;
        }
        const seat = stillAdminOf(context, room);
        respond(
          callback,
          "error" in seat
            ? seat
            : { success: true, config: toWebinarConfigSnapshot(config, room.getWebinarAttendeeCount()) },
        );
      } catch (error) {
        respond(callback, { error: (error as Error).message });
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

      changeWebinarRoom(state, room.channelId, () => {
        rotateWebinarLinkSlug({
          webinarConfig,
          webinarLinks: state.webinarLinks,
          room,
        });
        webinarConfig.linkVersion += 1;
      }, notifyRoomConfig(state, () => io));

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
