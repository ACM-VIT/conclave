import type { WebRtcTransport } from "mediasoup/types";
import type { Server as SocketIOServer } from "socket.io";
import { Absence } from "../config/classes/Absence.js";
import type { Client } from "../config/classes/Client.js";
import type { Room } from "../config/classes/Room.js";
import { config } from "../config/config.js";
import { Logger } from "../utilities/loggers.js";
import { ensureHost, teardownClient } from "./admin/controlPlane.js";
import { cleanupRoom } from "./rooms.js";
import { runDetached } from "./runDetached.js";
import type { ConnectionContext } from "./socket/context.js";
import type { SfuState } from "./state.js";

const LAST_PACKETS_ARRIVE_WITHIN_MS = 1_000;
const MEDIA_IS_SILENT_AFTER_MS = 3_000;
export const OTHERS_ARE_TOLD_AFTER_MS = LAST_PACKETS_ARRIVE_WITHIN_MS + MEDIA_IS_SILENT_AFTER_MS;
export const SHARE_ENDS_AFTER_MS = 15_000;

const LEFT_FOR_GOOD = new Set([
  "client namespace disconnect",
  "server namespace disconnect",
  "server shutting down",
  "forced close",
  "forced server close",
]);

type Seat = { io: SocketIOServer; state: SfuState; room: Room; client: Client };

const seatOf = ({ io, state, socket, currentRoom, currentClient }: ConnectionContext): Seat | null =>
  currentRoom &&
  currentClient?.socket.id === socket.id &&
  state.rooms.get(currentRoom.channelId) === currentRoom &&
  currentRoom.getClient(currentClient.id) === currentClient
    ? { io, state, room: currentRoom, client: currentClient }
    : null;

const bytesHeardOn = async (transport: WebRtcTransport | null): Promise<number> => {
  if (!transport || transport.closed) return 0;
  const stats = await transport.getStats();
  return stats.find((stat) => stat.type === "transport")?.bytesReceived ?? 0;
};

const bytesHeardFrom = async ({ producerTransport, consumerTransport }: Client): Promise<number> => {
  const heard = await Promise.all(
    [producerTransport, consumerTransport].map((transport) => bytesHeardOn(transport).catch(() => 0)),
  );
  return heard.reduce((total, bytes) => total + bytes, 0);
};

const onceMediaIsSilent = (client: Client, act: () => void): (() => void) => {
  let stopped = false;
  let timer: NodeJS.Timeout;
  const lookIn = (delayMs: number, before: number | null): void => {
    timer = setTimeout(
      () =>
        runDetached("Listening for a dropped seat", async () => {
          const heard = await bytesHeardFrom(client);
          if (stopped) return;
          if (heard === before) act();
          else lookIn(MEDIA_IS_SILENT_AFTER_MS, heard);
        }),
      delayMs,
    );
  };
  lookIn(LAST_PACKETS_ARRIVE_WITHIN_MS, null);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};

const connectionState = (
  room: Room,
  client: Client,
  state: "reconnecting" | "reconnected",
  details: { reason: string } | { downtimeMs: number },
) => ({ userId: client.id, roomId: room.id, state, ...details, updatedAt: Date.now() });

const tellRoom = (room: Room, client: Client, notice: ReturnType<typeof connectionState>): void => {
  if (client.isWebinarAttendee) return;
  for (const other of room.clients.values()) {
    if (other.id !== client.id && !other.isWebinarAttendee) {
      other.socket.emit("participantConnectionState", notice);
    }
  }
};

export const tellWhoIsAway = (room: Room, newcomer: Client): void => {
  if (newcomer.isWebinarAttendee) return;
  for (const [userId, { told, reason }] of room.absences) {
    const client = room.getClient(userId);
    if (!told || !client || client.isWebinarAttendee || userId === newcomer.id) continue;
    newcomer.socket.emit(
      "participantConnectionState",
      connectionState(room, client, "reconnecting", { reason }),
    );
  }
};

export const tellReturned = (room: Room, client: Client, absence: Absence): void => {
  if (!absence.told) return;
  tellRoom(
    room,
    client,
    connectionState(room, client, "reconnected", { downtimeMs: Date.now() - absence.since }),
  );
};

const endSeat = ({ io, state, room, client }: Seat): void => {
  teardownClient({ io, state, room, userId: client.id });
  cleanupRoom(state, room);
  ensureHost(io, state, room);
  Logger.info(`User ${client.id} left room ${room.id}`);
};

const endAbsentSeat = (seat: Seat): void => {
  endSeat(seat);
  seat.client.socket.conn.close(true);
};

const beginAbsence = (seat: Seat, since: number, reason: string): Absence => {
  const { room, client } = seat;
  const absence = new Absence(since, reason);
  room.beginAbsence(client.id, absence);
  room.refreshWebcamReceiverCapacityProofs();
  absence.after(since + config.socket.disconnectGraceMs - Date.now(), () => endAbsentSeat(seat));
  return absence;
};

const tellOthers = (seat: Seat, absence: Absence): void => {
  const { room, client } = seat;
  if (room.hasLaterSeatOfSamePerson(client.id, absence.since)) {
    endAbsentSeat(seat);
    return;
  }
  absence.told = true;
  tellRoom(room, client, connectionState(room, client, "reconnecting", { reason: absence.reason }));
  absence.after(SHARE_ENDS_AFTER_MS - OTHERS_ARE_TOLD_AFTER_MS, () => {
    client.getProducer("video", "screen")?.close();
    client.getProducer("audio", "screen")?.close();
  });
};

export const isKeptAfter = (reason: string): boolean =>
  config.socket.disconnectGraceMs > 0 && !LEFT_FOR_GOOD.has(reason);

export const dropSeat = (context: ConnectionContext, reason: string): void => {
  const seat = seatOf(context);
  if (!seat) return;
  if (!isKeptAfter(reason)) {
    endSeat(seat);
    return;
  }
  if (seat.room.isAbsent(seat.client.id)) return;
  const absence = beginAbsence(seat, Date.now(), reason);
  absence.untilItEnds(onceMediaIsSilent(seat.client, () => tellOthers(seat, absence)));
};

export const watchForSilence = (context: ConnectionContext): void => {
  const { conn } = context.socket;
  let heardAt = Date.now();
  let stopListening = (): void => {};
  conn.on("packetCreate", ({ type }: { type: string }) => {
    const seat = type === "ping" ? seatOf(context) : null;
    if (!seat) return;
    stopListening();
    stopListening = onceMediaIsSilent(seat.client, () => {
      if (seatOf(context)?.client === seat.client && !seat.room.isAbsent(seat.client.id)) {
        tellOthers(seat, beginAbsence(seat, heardAt, "ping timeout"));
      }
    });
  });
  conn.on("packet", () => {
    heardAt = Date.now();
    stopListening();
    const seat = seatOf(context);
    const absence = seat?.room.endAbsence(seat.client.id);
    if (!seat || !absence) return;
    seat.room.refreshWebcamReceiverCapacityProofs();
    tellReturned(seat.room, seat.client, absence);
  });
  conn.on("close", () => stopListening());
};
