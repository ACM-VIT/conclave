import type { WebRtcTransport } from "mediasoup/types";
import type { Server as SocketIOServer } from "socket.io";
import type { Client } from "../config/classes/Client.js";
import { LostLine } from "../config/classes/LostLine.js";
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
const MEDIA_IS_BACK_WITHIN_MS = 1_000;
const WAIT_FOR_AWAY_MS = 11_000;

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

const connectionState = (
  room: Room,
  client: Client,
  state: "reconnecting" | "reconnected",
  details: { reason: string } | { downtimeMs: number },
) => ({ userId: client.id, roomId: room.id, state, ...details, updatedAt: Date.now() });

const tellRoom = (room: Room, client: Client, notice: ReturnType<typeof connectionState>): void => {
  if (client.isWebinarAttendee) return;
  for (const other of room.clients.values()) {
    if (other.id !== client.id) other.socket.emit("participantConnectionState", notice);
  }
};

export const tellWhoIsAway = (room: Room, newcomer: Client): void => {
  for (const [userId, line] of room.lostLines) {
    const client = room.getClient(userId);
    if (!line.isAway || !client || client.isWebinarAttendee || userId === newcomer.id) continue;
    newcomer.socket.emit(
      "participantConnectionState",
      connectionState(room, client, "reconnecting", { reason: line.reason }),
    );
  }
};

export const tellReturned = (room: Room, client: Client, { silentSince }: LostLine): void => {
  if (silentSince === null) return;
  const downtimeMs = Date.now() - silentSince;
  tellRoom(room, client, connectionState(room, client, "reconnected", { downtimeMs }));
};

const endSeat = ({ io, state, room, client }: Seat, replacedBy?: string): void => {
  teardownClient({ io, state, room, userId: client.id, replacedBy });
  cleanupRoom(state, room);
  ensureHost(io, state, room);
  Logger.info(`User ${client.id} left room ${room.id}`);
};

const stopWaiting = (seat: Seat, line: LostLine): void => {
  const { room, client } = seat;
  const later = room.laterSeatOfSamePerson(client.id);
  const share = [client.getProducer("video", "screen"), client.getProducer("audio", "screen")];
  if (!later && !share.some(Boolean)) return;
  closeLine(seat, line);
  client.socket.conn.close(true);
  for (const producer of share) producer?.close();
  if (later) endSeat(seat, later.id);
};

const mediaIsSilent = (seat: Seat, line: LostLine): void => {
  if (line.isAway) return;
  const { room, client } = seat;
  line.silentSince = client.heardAt;
  room.refreshWebcamReceiverCapacityProofs();
  tellRoom(room, client, connectionState(room, client, "reconnecting", { reason: line.reason }));
  line.after("stopWaiting", WAIT_FOR_AWAY_MS, () => stopWaiting(seat, line));
};

const mediaIsHeard = (seat: Seat, line: LostLine): void => {
  const { room, client } = seat;
  client.heardAt = Date.now();
  if (line.isClosed) endSeatOnceUnheard(seat, line);
  if (!line.isAway) return;
  line.cancel("stopWaiting");
  tellReturned(room, client, line);
  line.silentSince = null;
  room.refreshWebcamReceiverCapacityProofs();
};

const listen = (seat: Seat, line: LostLine, delayMs: number, before: number | null): void => {
  const { room, client } = seat;
  line.after("listen", delayMs, () =>
    runDetached("Listening for a dropped seat", async () => {
      const bytes = await bytesHeardFrom(client);
      if (room.lostLines.get(client.id) !== line) return;
      if (before !== null) (bytes > before ? mediaIsHeard : mediaIsSilent)(seat, line);
      listen(seat, line, line.isAway ? MEDIA_IS_BACK_WITHIN_MS : MEDIA_IS_SILENT_AFTER_MS, bytes);
    }),
  );
};

const loseLine = (seat: Seat, reason: string): LostLine => {
  const line = new LostLine(reason);
  seat.room.lostLines.set(seat.client.id, line);
  listen(seat, line, LAST_PACKETS_ARRIVE_WITHIN_MS, null);
  return line;
};

const endSeatOnceUnheard = (seat: Seat, line: LostLine): void => {
  const { room, client } = seat;
  line.after("endSeat", client.heardAt + config.socket.disconnectGraceMs - Date.now(), () =>
    endSeat(seat, room.laterSeatOfSamePerson(client.id)?.id),
  );
};

const closeLine = (seat: Seat, line: LostLine): void => {
  line.isClosed = true;
  seat.room.refreshWebcamReceiverCapacityProofs();
  endSeatOnceUnheard(seat, line);
};

export const isKeptAfter = (reason: string): boolean =>
  config.socket.disconnectGraceMs > 0 && !LEFT_FOR_GOOD.has(reason);

export const dropSeat = (context: ConnectionContext, reason: string): void => {
  const seat = seatOf(context);
  if (!seat) return;
  const line = seat.room.lostLines.get(seat.client.id);
  if (line?.isClosed) return;
  if (isKeptAfter(reason)) closeLine(seat, line ?? loseLine(seat, reason));
  else endSeat(seat);
};

export const watchLine = (context: ConnectionContext): void => {
  const { conn } = context.socket;
  conn.on("packetCreate", ({ type }: { type: string }) => {
    const seat = type === "ping" ? seatOf(context) : null;
    if (seat && !seat.room.lostLines.has(seat.client.id)) loseLine(seat, "ping timeout");
  });
  conn.on("packet", () => {
    const seat = seatOf(context);
    if (!seat) return;
    const { room, client } = seat;
    client.heardAt = Date.now();
    const line = room.regainLine(client.id);
    if (!line?.isAway) return;
    room.refreshWebcamReceiverCapacityProofs();
    tellReturned(room, client, line);
  });
};
