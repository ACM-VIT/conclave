import type { Server as SocketIOServer } from "socket.io";
import type { Room } from "../config/classes/Room.js";
import type { RoomEndedNotification } from "../types.js";
import { ensureHost, forceRemoveClientNow } from "./admin/controlPlane.js";
import { canonicalizeClientId } from "./clientIds.js";
import { DEFAULT_END_ROOM_MESSAGE } from "./endRoom.js";
import type { SfuState } from "./state.js";

export const viewerKeyOf = (clientId: string, link: string, seatId: string): string =>
  JSON.stringify([canonicalizeClientId(clientId), link.toLowerCase(), seatId]);

export const settleWebinarAudience = (
  io: SocketIOServer,
  state: SfuState,
  room: Room,
  changedBy: string,
): void => {
  if (state.webinarConfigs.get(room.channelId)?.enabled) {
    state.putOutViewers.forgetRoom(room.channelId);
    return;
  }
  const audience = [...room.clients.values()].filter((client) => client.isWebinarAttendee);
  if (audience.length === 0) return;
  const notice: RoomEndedNotification = { roomId: room.id, message: DEFAULT_END_ROOM_MESSAGE, endedBy: changedBy };
  state.putOutViewers.remember(room.channelId, notice, audience.flatMap(({ viewerKey }) => viewerKey ?? []));
  for (const { id: userId, socket } of audience) {
    socket.emit("roomEnded", notice);
    forceRemoveClientNow({ io, state, room, userId, handOff: false });
    socket.disconnect(true);
  }
  ensureHost(io, state, room);
};
