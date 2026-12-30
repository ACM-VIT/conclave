import type { z } from "zod";
import {
  mayUseSharedBrowser,
  sharedBrowserAccessChange,
  sharedBrowserAddress,
  sharedBrowserControl,
  sharedBrowserInputs,
  sharedBrowserPageSize,
  type SharedBrowserPageSize,
  type SharedBrowserReply,
  type SharedBrowserSelection,
  type SharedBrowserState,
} from "@conclave/meeting-core/shared-browser";
import { Admin } from "../../../config/classes/Admin.js";
import type { Client } from "../../../config/classes/Client.js";
import type { Room } from "../../../config/classes/Room.js";
import { Logger } from "../../../utilities/loggers.js";
import { describeBrowserServiceError, getKitesurfBrowsers } from "../../browserServiceClient.js";
import { normalizeBrowserUrl } from "../../sharedBrowser/address.js";
import type { ConnectionContext } from "../context.js";
import { RATE_LIMITS, takeToken, type TokenBucketOptions } from "../rateLimit.js";
import { respond } from "./ack.js";

type Ack<Answer = SharedBrowserReply> = (answer: Answer | { error: string }) => void;
type Seat = { client: Client; room: Room; channelId: string };

const FIRST_PAGE_SIZE: SharedBrowserPageSize = { width: 1280, height: 800 };
const NOT_IN_ROOM = "Not in a room";
const TOO_MANY = "Too many browser control requests; please retry shortly";
const BLOCKED_ADDRESS = "That address can't be opened here.";
const NOT_ACTIVE = "No active browser session";
const NOT_ALLOWED = "Only the person sharing can use this page";

const readAddress = (payload: unknown): string | null => {
  const request = sharedBrowserAddress.safeParse(payload);
  return request.success ? normalizeBrowserUrl(request.data.url) : null;
};

const isHost = (client: Client): boolean => client instanceof Admin && !client.isObserver;

export const registerKitesurfBrowserHandlers = (context: ConnectionContext): void => {
  const { io, socket } = context;
  let watchedChannelId: string | null = null;

  const stopWatching = (): void => {
    if (watchedChannelId) getKitesurfBrowsers().unwatch(watchedChannelId, socket.id);
    watchedChannelId = null;
  };

  const seatFor = (
    event: string,
    limit: TokenBucketOptions,
    mayAct: (seat: Seat) => boolean,
    refusal: string,
  ): Seat | { error: string } => {
    const client = context.currentClient;
    const room = context.currentRoom;
    if (!client || !room) return { error: NOT_IN_ROOM };
    const seat = { client, room, channelId: room.channelId };
    if (!mayAct(seat)) return { error: refusal };
    return takeToken(socket, event, limit) ? seat : { error: TOO_MANY };
  };

  const isSeated = ({ client, room }: Seat): boolean =>
    socket.connected && context.currentRoom === room && room.getClient(client.id) === client;

  const mayUse = ({ client, channelId }: Seat): boolean => {
    const browser = getKitesurfBrowsers().state(channelId);
    return Boolean(
      browser?.page &&
        mayUseSharedBrowser(
          { access: browser.page.access, controllerUserId: browser.controllerUserId },
          { userId: client.id, isObserver: client.isObserver },
        ),
    );
  };

  const onRequest = <Schema extends z.ZodType>(
    event: string,
    schema: Schema,
    limit: TokenBucketOptions,
    mayAct: (seat: Seat) => boolean,
    refusal: string,
    act: (seat: Seat, request: z.infer<Schema>) => void,
  ): void => {
    socket.on(event, (payload: unknown, ack?: Ack) => {
      const seat = seatFor(event, limit, mayAct, refusal);
      if ("error" in seat) {
        respond(ack, seat);
        return;
      }
      const request = schema.safeParse(payload);
      if (!request.success) {
        respond(ack, { error: "Invalid request" });
        return;
      }
      if (!getKitesurfBrowsers().has(seat.channelId)) {
        respond(ack, { error: NOT_ACTIVE });
        return;
      }
      act(seat, request.data);
      respond(ack, { success: true });
    });
  };

  socket.on("browser:launch", async (payload: unknown, ack?: Ack) => {
    const seat = seatFor(
      "browser:launch",
      RATE_LIMITS.sharedBrowserControl,
      ({ client }) => isHost(client),
      "Only admins can launch the shared browser",
    );
    if ("error" in seat) {
      respond(ack, seat);
      return;
    }
    const url = readAddress(payload);
    if (!url) {
      respond(ack, { error: BLOCKED_ADDRESS });
      return;
    }
    const { client, room, channelId } = seat;
    try {
      const browsers = getKitesurfBrowsers();
      if (browsers.has(channelId)) {
        respond(ack, { error: "Browser session already active" });
        return;
      }
      await browsers.launch({
        channelId,
        roomId: room.id,
        url,
        size: FIRST_PAGE_SIZE,
        controllerUserId: client.id,
        announce: (event: "browser:state" | "browser:closed", notice: unknown) => void io.to(channelId).emit(event, notice),
        tellViewers: (viewerIds: string[], event: "browser:cursorOwners" | "browser:cursors", news: unknown) =>
          void io.local.to(viewerIds).emit(event, news),
        onSeatsChanged: (listener) => room.onLifecycle(listener),
      });
      Logger.success(`Browser launched in room ${room.id}`);
      respond(ack, { success: true });
    } catch (error) {
      Logger.error("[SharedBrowser] Failed to launch:", error);
      respond(ack, { error: describeBrowserServiceError(error) });
    }
  });

  socket.on("browser:navigate", (payload: unknown, ack?: Ack) => {
    const seat = seatFor("browser:navigate", RATE_LIMITS.sharedBrowserControl, mayUse, NOT_ALLOWED);
    if ("error" in seat) {
      respond(ack, seat);
      return;
    }
    const url = readAddress(payload);
    if (!url) {
      respond(ack, { error: BLOCKED_ADDRESS });
      return;
    }
    getKitesurfBrowsers().navigate(seat.channelId, url);
    respond(ack, { success: true });
  });

  socket.on("browser:close", async (ack?: Ack) => {
    const seat = seatFor(
      "browser:close",
      RATE_LIMITS.sharedBrowserControl,
      ({ client }) => isHost(client),
      "Only admins can close the shared browser",
    );
    if ("error" in seat) {
      respond(ack, seat);
      return;
    }
    await getKitesurfBrowsers()
      .close(seat.channelId, seat.client.id)
      .catch((error: unknown) => Logger.warn("[SharedBrowser] Failed to close:", error));
    respond(ack, { success: true });
  });

  onRequest(
    "browser:setAccess",
    sharedBrowserAccessChange,
    RATE_LIMITS.sharedBrowserControl,
    ({ client }) => isHost(client),
    "Only admins can control the shared browser",
    ({ channelId }, { access }) => getKitesurfBrowsers().setAccess(channelId, access),
  );

  onRequest(
    "browser:control",
    sharedBrowserControl,
    RATE_LIMITS.sharedBrowserControl,
    mayUse,
    NOT_ALLOWED,
    ({ channelId }, { action }) => getKitesurfBrowsers().control(channelId, action),
  );

  onRequest(
    "browser:resize",
    sharedBrowserPageSize,
    RATE_LIMITS.sharedBrowserControl,
    ({ client, channelId }) =>
      !client.isObserver && getKitesurfBrowsers().state(channelId)?.controllerUserId === client.id,
    "Only the person sharing sets the page size",
    ({ channelId }, size) => getKitesurfBrowsers().resize(channelId, size),
  );

  onRequest(
    "browser:input",
    sharedBrowserInputs,
    RATE_LIMITS.sharedBrowserInput,
    mayUse,
    NOT_ALLOWED,
    (seat, inputs) =>
      getKitesurfBrowsers().input(
        seat.channelId,
        { id: socket.id, userId: seat.client.id, mayUse: () => isSeated(seat) && mayUse(seat) },
        inputs,
      ),
  );

  socket.on("browser:copy", async (ack?: Ack<SharedBrowserSelection>) => {
    const seat = seatFor("browser:copy", RATE_LIMITS.sharedBrowserControl, mayUse, NOT_ALLOWED);
    if ("error" in seat) {
      respond(ack, seat);
      return;
    }
    try {
      respond(ack, { text: await getKitesurfBrowsers().selection(seat.channelId) });
    } catch {
      respond(ack, { error: "The selection could not be copied" });
    }
  });

  socket.on("browser:watch", (ack?: Ack) => {
    const seat = seatFor("browser:watch", RATE_LIMITS.sharedBrowserWatch, () => true, "");
    if ("error" in seat) {
      respond(ack, seat);
      return;
    }
    stopWatching();
    watchedChannelId = seat.channelId;
    getKitesurfBrowsers().watch(seat.channelId, {
      id: socket.id,
      isPresent: () => isSeated(seat),
      isReady: () => socket.conn.transport.writable,
      show: (message, onDrawn) => {
        socket
          .compress(false)
          .emit("browser:frame", Buffer.from(message.buffer, message.byteOffset, message.byteLength), (isDrawn: unknown) =>
            onDrawn(isDrawn !== false),
          );
      },
    });
    respond(ack, { success: true });
  });

  socket.on("browser:unwatch", stopWatching);
  socket.on("disconnect", () => {
    stopWatching();
    if (context.currentRoom) getKitesurfBrowsers().depart(context.currentRoom.channelId, socket.id);
  });

  socket.on("browser:getState", (ack?: (state: SharedBrowserState) => void) => {
    const room = context.currentRoom;
    const state = room ? getKitesurfBrowsers().state(room.channelId) : null;
    respond(ack, state ?? { active: false, roomId: room?.id });
  });

  socket.on("browser:activity", () => {
    const seat = seatFor("browser:activity", RATE_LIMITS.sharedBrowserControl, ({ client }) => isHost(client), "");
    if (!("error" in seat)) getKitesurfBrowsers().touch(seat.channelId);
  });
};
