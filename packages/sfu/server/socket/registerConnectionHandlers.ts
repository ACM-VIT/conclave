import { registerRoomAiHandlers } from "./handlers/roomAiHandlers.js";
import type { Server as SocketIOServer } from "socket.io";
import { Logger } from "../../utilities/loggers.js";
import { watchLine } from "../seatAbsence.js";
import type { SfuState } from "../state.js";
import {
  createConnectionContext,
  forgetLostSeat,
  setSocketContext,
} from "./context.js";
import { guardSocketListeners } from "./guardListeners.js";
import { registerChatHandlers } from "./handlers/chatHandlers.js";
import { registerChatReactionHandlers } from "./handlers/chatReactionHandlers.js";
import { registerDisconnectHandlers } from "./handlers/disconnectHandlers.js";
import { registerDisplayNameHandlers } from "./handlers/displayNameHandlers.js";
import { registerHandHandlers } from "./handlers/handHandlers.js";
import { registerJoinRoomHandler } from "./handlers/joinRoom.js";
import { registerMediaHandlers } from "./handlers/mediaHandlers.js";
import { registerMeetingHandlers } from "./handlers/meetingHandlers.js";
import { registerReactionHandlers } from "./handlers/reactionHandlers.js";
import { registerReportHandlers } from "./handlers/reportHandlers.js";
import { registerRouterHandlers } from "./handlers/routerHandlers.js";
import { registerSharedBrowserHandlers } from "./handlers/sharedBrowserHandlers.js";
import { registerTransportHandlers } from "./handlers/transportHandlers.js";
import { registerTranscriptHandlers } from "./handlers/transcriptHandlers.js";
import { registerAppsHandlers } from "./handlers/appsHandlers.js";
import {
  registerAuthorityHandlers,
  registerAuthorityOffHandlers,
} from "./handlers/authorityHandlers.js";
import { registerGameHandlers } from "./handlers/gameHandlers.js";
import { registerWebinarHandlers } from "./handlers/webinarHandlers.js";
import { registerWebinarInteractionHandlers } from "./handlers/webinarInteractionHandlers.js";

export const registerConnectionHandlers = (
  io: SocketIOServer,
  state: SfuState,
): void => {
  io.on("connection", (socket) => {
    Logger.info(`Client connected: ${socket.id}`);
    const context = createConnectionContext(io, socket, state);
    setSocketContext(socket, context);
    watchLine(context);
    guardSocketListeners(socket, () => forgetLostSeat(context));
    socket.conn.on("packetCreate", ({ type }: { type: string }) => {
      if (type === "ping") context.currentClient?.turnedOffByHost.pingSent();
    });
    socket.conn.on("heartbeat", () => context.currentClient?.turnedOffByHost.pingAnswered());

    registerJoinRoomHandler(context);
    registerRouterHandlers(context);
    registerTransportHandlers(context);
    registerMediaHandlers(context);
    registerDisplayNameHandlers(context);
    registerChatHandlers(context);
    registerRoomAiHandlers(context);
    registerChatReactionHandlers(context);
    registerReportHandlers(context);
    registerReactionHandlers(context);
    registerHandHandlers(context);
    registerAppsHandlers(context);
    if (state.appsAuthority) registerAuthorityHandlers(context);
    else registerAuthorityOffHandlers(context);
    registerGameHandlers(context);
    registerMeetingHandlers(context);
    registerWebinarHandlers(context);
    registerWebinarInteractionHandlers(context);
    registerSharedBrowserHandlers(context);
    registerTranscriptHandlers(context);
    registerDisconnectHandlers(context);
  });
};
