import type { Server as SocketIOServer } from "socket.io";
import type { Room } from "../config/classes/Room.js";
import { forceCloseRoom, isCurrentRoom, markRoomEnded } from "./rooms.js";
import type { SfuState } from "./state.js";

export const endRoomForEveryone = (
  io: SocketIOServer,
  state: SfuState,
  room: Room,
  { message, endedBy, closeAfterMs = 0 }: { message: string; endedBy: string; closeAfterMs?: number },
): void => {
  const waiting = () => Array.from(room.pendingClients.values(), (pending) => pending.socket);

  const notice = { roomId: room.id, message, endedBy };
  markRoomEnded(state, room, { message, endedBy });
  io.to(room.channelId).emit("roomEnded", notice);
  for (const socket of waiting()) socket.emit("roomEnded", notice);

  const close = () => {
    if (!isCurrentRoom(state, room)) return;
    const closed = { roomId: room.id, reason: message };
    const stillWaiting = waiting();
    io.to(room.channelId).emit("roomClosed", closed);
    io.in(room.channelId).disconnectSockets(true);
    for (const socket of stillWaiting) {
      socket.emit("roomClosed", closed);
      socket.disconnect(true);
    }
    forceCloseRoom(state, room);
  };
  if (closeAfterMs > 0) setTimeout(close, closeAfterMs);
  else close();
};
