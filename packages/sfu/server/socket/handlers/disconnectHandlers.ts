import { config } from "../../../config/config.js";
import { Logger } from "../../../utilities/loggers.js";
import { cleanupRoom } from "../../rooms.js";
import { disconnectNextMeetingLobby } from "../../nextMeetingLobby.js";
import { withdrawWaitingRequest } from "../../admin/controlPlane.js";
import { dropSeat, isKeptAfter } from "../../seatAbsence.js";
import type { ConnectionContext } from "../context.js";
import { interruptUnfinishedConclaveAnswers } from "../conclaveRelayLifecycle.js";

export const registerDisconnectHandlers = (
  context: ConnectionContext,
): void => {
  const { socket, state, io } = context;

  socket.on("disconnect", (reason) => {
    context.joinAttempts += 1;
    Logger.info(`Client disconnected: ${socket.id} (${reason})`);
    interruptUnfinishedConclaveAnswers(io, context.unfinishedConclaveAnswers);

    dropSeat(context, reason);

    if (context.pendingRoomChannelId && context.pendingUserKey) {
      disconnectNextMeetingLobby(
        state,
        context.pendingRoomChannelId,
        context.pendingUserKey,
        socket.id,
        isKeptAfter(reason) ? config.socket.disconnectGraceMs : 0,
      );
      const pendingRoom = state.rooms.get(context.pendingRoomChannelId);
      if (pendingRoom) {
        const pending = pendingRoom.pendingClients.get(context.pendingUserKey);
        if (pending?.socket?.id === socket.id) {
          withdrawWaitingRequest(pendingRoom, context.pendingUserKey);
          cleanupRoom(state, pendingRoom);
        }
      }
    }

    context.currentRoom = null;
    context.currentClient = null;
    context.pendingRoomId = null;
    context.pendingRoomChannelId = null;
    context.pendingUserKey = null;
    context.currentUserKey = null;
  });
};
