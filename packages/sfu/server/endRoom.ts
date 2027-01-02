import type { Server as SocketIOServer } from "socket.io";
import type { Room } from "../config/classes/Room.js";
import { forceCloseRoom, isCurrentRoom, noteMeetingOver } from "./rooms.js";
import type { SfuState } from "./state.js";

export const DEFAULT_END_ROOM_MESSAGE = "This meeting has been ended by the host.";

export const endRoomForEveryone = (
  io: SocketIOServer,
  state: SfuState,
  room: Room,
  { message, endedBy, closeAfterMs = 0 }: { message: string; endedBy: string; closeAfterMs?: number },
): void => {
  if (!isCurrentRoom(state, room)) return;
  const notice = { roomId: room.id, message, endedBy };
  const closed = { roomId: room.id, reason: message };
  const close = () => {
    if (!isCurrentRoom(state, room)) return;
    io.to(room.channelId).emit("roomClosed", closed);
    io.in(room.channelId).disconnectSockets(true);
    forceCloseRoom(state, room);
  };
  const ending = room.beginEnding(notice, closeAfterMs, close);
  if (!ending) return;
  const slug = state.webinarConfigs.get(room.channelId)?.linkSlug;
  state.roomEndings.remember(room.channelId, ending, slug ? { slug, clientId: room.clientId } : null);
  noteMeetingOver(state, room);
  io.to(room.channelId).emit("roomEnded", notice);
  for (const { socket } of room.pendingClients.values()) {
    socket.emit("roomEnded", notice);
    socket.emit("roomClosed", closed);
  }

  if (closeAfterMs <= 0) close();
};
