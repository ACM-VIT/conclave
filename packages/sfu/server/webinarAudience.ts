import type { Server as SocketIOServer } from "socket.io";
import type { Room } from "../config/classes/Room.js";
import type { RoomEndedNotification } from "../types.js";
import { ensureHost, forceRemoveClientNow } from "./admin/controlPlane.js";
import { DEFAULT_END_ROOM_MESSAGE } from "./endRoom.js";
import type { SfuState } from "./state.js";

const putOut = new WeakMap<Room, Map<string, RoomEndedNotification>>();

const isWebinarOn = (state: SfuState, room: Room): boolean =>
  state.webinarConfigs.get(room.channelId)?.enabled === true;

export const webinarEndedFor = (
  state: SfuState,
  room: Room | undefined,
  userId: string,
): RoomEndedNotification | null =>
  room && !isWebinarOn(state, room) ? putOut.get(room)?.get(userId) ?? null : null;

export const putOutAudienceOfStoppedWebinar = (
  io: SocketIOServer,
  state: SfuState,
  room: Room,
  endedBy = "server",
): void => {
  if (isWebinarOn(state, room)) {
    putOut.delete(room);
    return;
  }
  const audience = [...room.clients.values()].filter((client) => client.isWebinarAttendee);
  if (audience.length === 0) return;
  const notice: RoomEndedNotification = { roomId: room.id, message: DEFAULT_END_ROOM_MESSAGE, endedBy };
  const told = putOut.get(room) ?? new Map<string, RoomEndedNotification>();
  putOut.set(room, told);
  for (const { id: userId, socket } of audience) {
    told.set(userId, notice);
    socket.emit("roomEnded", notice);
    forceRemoveClientNow({ io, state, room, userId, handOff: false });
    socket.disconnect(true);
  }
  ensureHost(io, state, room);
};
