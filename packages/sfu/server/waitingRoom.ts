import type { Socket } from "socket.io";
import { UNNAMED_PARTICIPANT } from "@conclave/meeting-core/public-name";
import {
  hostNameSchema,
  type JoinRejected,
  type WaitingRoomStatus,
} from "@conclave/meeting-core/waiting-room";
import type { Room } from "../config/classes/Room.js";
import { isGuestUserKey } from "./identity.js";

const HOST_AVAILABLE = "A host is available to let you in.";
const NO_HOST = "No one to let you in.";
const WAITING_FOR_HOST = {
  locked: "This meeting is locked. Waiting for the host to let you in.",
  waiting: "Waiting for the host to let you in.",
};

const lastTold = new WeakMap<Socket, string>();

const shownNameOf = (room: Room, userId: string): string | null => {
  const seat = room.getClient(userId);
  const name = room.getDisplayNameForUser(userId);
  if (!seat || seat.isObserver || name === UNNAMED_PARTICIPANT || isGuestUserKey(name)) return null;
  return hostNameSchema.safeParse(name).data ?? null;
};

const hostOf = (room: Room): Pick<WaitingRoomStatus, "hostPresent" | "hostName"> => {
  const hostUserId = room.getHostUserId();
  const seats = [...(hostUserId === null ? [] : [hostUserId]), ...room.getAdminUserIds()];
  const names = seats.map((userId) => shownNameOf(room, userId));
  return { hostPresent: room.hasActiveAdmin(), hostName: names.find((name) => name !== null) ?? null };
};

const send = (socket: Socket, status: WaitingRoomStatus): void => {
  lastTold.set(socket, JSON.stringify([status.roomId, status.hostPresent, status.hostName]));
  socket.emit("waitingRoomStatus", status);
};

export const tellWaitingAlone = (socket: Socket, roomId: string, message: string): void =>
  send(socket, { roomId, message, hostPresent: false, hostName: null });

export const tellStartedWaiting = (room: Room, socket: Socket, reason: "locked" | "waiting"): void => {
  const host = hostOf(room);
  const message = host.hostPresent || reason === "locked" ? WAITING_FOR_HOST[reason] : NO_HOST;
  send(socket, { roomId: room.id, message, ...host });
};

export const tellWaitingWhoHosts = (room: Room): void => {
  if (room.pendingClients.size === 0) return;
  const host = hostOf(room);
  const message = host.hostPresent ? HOST_AVAILABLE : NO_HOST;
  const now = JSON.stringify([room.id, host.hostPresent, host.hostName]);
  for (const { socket } of room.pendingClients.values()) {
    if (lastTold.get(socket) !== now) send(socket, { roomId: room.id, message, ...host });
  }
};

export const tellRejected = (room: Room, socket: Socket, decidedBy?: string): void => {
  const hostName = decidedBy === undefined ? null : shownNameOf(room, decidedBy);
  socket.emit("joinRejected", { roomId: room.id, hostName } satisfies JoinRejected);
};
