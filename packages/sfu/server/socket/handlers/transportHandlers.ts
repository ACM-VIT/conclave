import type { JoinTransports, JoinTransportsRequest } from "@conclave/meeting-core/join-transports";
import type { WebRtcTransport } from "mediasoup/types";
import type { Client } from "../../../config/classes/Client.js";
import type { Room } from "../../../config/classes/Room.js";
import type {
  CreateTransportResponse,
  ConnectTransportData,
  RestartIceData,
  RestartIceResponse,
  SetProducerTransportNetworkProfileData,
  SetProducerTransportNetworkProfileResponse,
} from "../../../types.js";
import { config } from "../../../config/config.js";
import { Logger } from "../../../utilities/loggers.js";
import {
  getProducerTransportMaxIncomingBitrate,
  isProducerTransportNetworkProfile,
} from "../../producerTransportNetworkProfile.js";
import type { ConnectionContext } from "../context.js";
import { connectWebRtcTransportOnce } from "../transportConnect.js";
import { respond } from "./ack.js";
import { RATE_LIMITS, takeToken } from "../rateLimit.js";
import { withDeadline } from "../../rooms.js";

const JOIN_TRANSPORTS_DEADLINE_MS = 1_000;

const MAX_TRANSPORT_ID_LENGTH = 256;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

const normalizeTransportId = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (
    !normalized ||
    normalized.length > MAX_TRANSPORT_ID_LENGTH ||
    CONTROL_CHARACTER_PATTERN.test(normalized)
  ) {
    return null;
  }
  return normalized;
};

const attachTransportIfSeatIsCurrent = (
  context: ConnectionContext,
  { room, client, transport, direction }: {
    room: Room;
    client: Client;
    transport: WebRtcTransport;
    direction: "producer" | "consumer";
  },
): boolean => {
  if (
    context.currentRoom !== room ||
    context.currentClient !== client ||
    room.getClient(client.id) !== client
  ) {
    try {
      transport.close();
    } catch {}
    return false;
  }

  const slot = direction === "producer" ? "producerTransport" : "consumerTransport";
  const previousTransport = client[slot];
  if (previousTransport && previousTransport.id !== transport.id) {
    if (direction === "consumer") client.closeConsumers();
    try {
      previousTransport.close();
    } catch {}
  }
  client[slot] = transport;

  const refreshCapacityProofs = () => {
    if (context.currentRoom && context.currentClient?.[slot] === transport) {
      context.currentRoom.refreshWebcamReceiverCapacityProofs();
    }
  };
  transport.on("icestatechange", refreshCapacityProofs);
  transport.on("dtlsstatechange", refreshCapacityProofs);
  transport.observer.on("close", refreshCapacityProofs);
  refreshCapacityProofs();
  return true;
};

const describeTransport = (transport: WebRtcTransport): CreateTransportResponse => ({
  id: transport.id,
  iceParameters: transport.iceParameters,
  iceCandidates: transport.iceCandidates.map((candidate) => ({ ...candidate, ip: candidate.address })),
  dtlsParameters: transport.dtlsParameters,
});

export const openJoinTransports = async (
  context: ConnectionContext,
  seat: { room: Room; client: Client },
  request: JoinTransportsRequest,
): Promise<JoinTransports<CreateTransportResponse>> => {
  const { room, client } = seat;
  const open = async (
    direction: "producer" | "consumer",
    event: "createProducerTransport" | "createConsumerTransport",
  ): Promise<WebRtcTransport | null> => {
    if (!takeToken(context.socket, event, RATE_LIMITS.transportCreate)) return null;
    let isLate = false;
    const opening = (async () => {
      try {
        const transport = await room.createWebRtcTransport(direction);
        if (isLate) {
          transport.close();
          return null;
        }
        return attachTransportIfSeatIsCurrent(context, { room, client, transport, direction })
          ? transport
          : null;
      } catch (error) {
        Logger.warn(`Could not open a ${direction} transport with the join`, error);
        return null;
      }
    })();
    const transport = await withDeadline(opening, null, JOIN_TRANSPORTS_DEADLINE_MS);
    isLate = true;
    return transport;
  };
  const [producer, consumer] = await Promise.all([
    request.producer && !client.isObserver ? open("producer", "createProducerTransport") : null,
    request.consumer ? open("consumer", "createConsumerTransport") : null,
  ]);
  return {
    ...(producer
      ? {
          producer: {
            ...describeTransport(producer),
            producerIds: client.reserveProducerIds(producer.id),
          },
        }
      : {}),
    ...(consumer ? { consumer: describeTransport(consumer) } : {}),
  };
};

export const registerTransportHandlers = (context: ConnectionContext): void => {
  const { socket } = context;

  socket.on(
    "createProducerTransport",
    async (
      callback: (response: CreateTransportResponse | { error: string }) => void,
    ) => {
      try {
        if (!context.currentRoom || !context.currentClient) {
          respond(callback, { error: "Not in a room" });
          return;
        }
        if (context.currentClient.isObserver) {
          respond(callback, {
            error: "Watch-only attendees cannot create producer transports",
          });
          return;
        }

        if (
          !takeToken(
            socket,
            "createProducerTransport",
            RATE_LIMITS.transportCreate,
          )
        ) {
          respond(callback, {
            error: "Too many transport requests; please retry shortly",
          });
          return;
        }

        const room = context.currentRoom;
        const client = context.currentClient;
        const transport = await room.createWebRtcTransport("producer");
        if (!attachTransportIfSeatIsCurrent(context, { room, client, transport, direction: "producer" })) {
          respond(callback, { error: "Left the room while creating the transport" });
          return;
        }

        respond(callback, describeTransport(transport));
      } catch (error) {
        Logger.error("Error creating producer transport:", error);
        respond(callback, { error: (error as Error).message });
      }
    },
  );

  socket.on(
    "createConsumerTransport",
    async (
      callback: (response: CreateTransportResponse | { error: string }) => void,
    ) => {
      try {
        if (!context.currentRoom || !context.currentClient) {
          respond(callback, { error: "Not in a room" });
          return;
        }

        if (
          !takeToken(
            socket,
            "createConsumerTransport",
            RATE_LIMITS.transportCreate,
          )
        ) {
          respond(callback, {
            error: "Too many transport requests; please retry shortly",
          });
          return;
        }

        const room = context.currentRoom;
        const client = context.currentClient;
        const transport = await room.createWebRtcTransport("consumer");
        if (!attachTransportIfSeatIsCurrent(context, { room, client, transport, direction: "consumer" })) {
          respond(callback, { error: "Left the room while creating the transport" });
          return;
        }

        respond(callback, describeTransport(transport));
      } catch (error) {
        Logger.error("Error creating consumer transport:", error);
        respond(callback, { error: (error as Error).message });
      }
    },
  );

  socket.on(
    "connectProducerTransport",
    async (
      data: ConnectTransportData,
      callback: (response: { success: boolean } | { error: string }) => void,
    ) => {
      try {
        const producerTransport = context.currentClient?.producerTransport;
        if (!producerTransport) {
          if (context.currentClient?.isObserver) {
            respond(callback, {
              error: "Watch-only attendees cannot connect producer transports",
            });
            return;
          }
          respond(callback, { error: "Producer transport not found" });
          return;
        }

        const transportId = normalizeTransportId(data?.transportId);
        if (data?.transportId !== undefined && !transportId) {
          respond(callback, { error: "Invalid transport ID" });
          return;
        }
        if (transportId && producerTransport.id !== transportId) {
          respond(callback, { error: "Stale producer transport" });
          return;
        }
        if (!isRecord(data?.dtlsParameters)) {
          respond(callback, { error: "Invalid DTLS parameters" });
          return;
        }

        if (producerTransport.closed) {
          respond(callback, { error: "Producer transport is closed" });
          return;
        }
        await connectWebRtcTransportOnce(
          producerTransport,
          data.dtlsParameters,
        );

        respond(callback, { success: true });
      } catch (error) {
        Logger.error("Error connecting producer transport:", error);
        respond(callback, { error: (error as Error).message });
      }
    },
  );

  socket.on(
    "connectConsumerTransport",
    async (
      data: ConnectTransportData,
      callback: (response: { success: boolean } | { error: string }) => void,
    ) => {
      try {
        const consumerTransport = context.currentClient?.consumerTransport;
        if (!consumerTransport) {
          respond(callback, { error: "Consumer transport not found" });
          return;
        }

        const transportId = normalizeTransportId(data?.transportId);
        if (data?.transportId !== undefined && !transportId) {
          respond(callback, { error: "Invalid transport ID" });
          return;
        }
        if (transportId && consumerTransport.id !== transportId) {
          respond(callback, { error: "Stale consumer transport" });
          return;
        }
        if (!isRecord(data?.dtlsParameters)) {
          respond(callback, { error: "Invalid DTLS parameters" });
          return;
        }

        if (consumerTransport.closed) {
          respond(callback, { error: "Consumer transport is closed" });
          return;
        }
        await connectWebRtcTransportOnce(
          consumerTransport,
          data.dtlsParameters,
        );

        respond(callback, { success: true });
      } catch (error) {
        Logger.error("Error connecting consumer transport:", error);
        respond(callback, { error: (error as Error).message });
      }
    },
  );

  socket.on(
    "setProducerTransportNetworkProfile",
    async (
      data: SetProducerTransportNetworkProfileData,
      callback: (
        response:
          | SetProducerTransportNetworkProfileResponse
          | { error: string },
      ) => void,
    ) => {
      try {
        if (!context.currentRoom || !context.currentClient) {
          respond(callback, { error: "Not in a room" });
          return;
        }
        if (context.currentClient.isObserver) {
          respond(callback, {
            error: "Watch-only attendees cannot control producer transports",
          });
          return;
        }
        if (
          !takeToken(
            socket,
            "setProducerTransportNetworkProfile",
            RATE_LIMITS.producerTransportProfile,
          )
        ) {
          respond(callback, {
            error: "Too many producer transport profile requests; please retry shortly",
          });
          return;
        }

        const transport = context.currentClient.producerTransport;
        if (!transport) {
          respond(callback, { error: "Producer transport not found" });
          return;
        }
        const transportId = normalizeTransportId(data?.transportId);
        if (data?.transportId !== undefined && !transportId) {
          respond(callback, { error: "Invalid transport ID" });
          return;
        }
        if (transportId && transport.id !== transportId) {
          respond(callback, { error: "Stale producer transport" });
          return;
        }
        if (transport.closed) {
          respond(callback, { error: "Producer transport is closed" });
          return;
        }
        if (!isProducerTransportNetworkProfile(data?.profile)) {
          respond(callback, { error: "Invalid producer transport profile" });
          return;
        }

        const maxIncomingBitrate = getProducerTransportMaxIncomingBitrate(
          data.profile,
          config.webRtcTransport.producerMaxIncomingBitrate,
        );
        await transport.setMaxIncomingBitrate(maxIncomingBitrate);
        respond(callback, {
          success: true,
          transportId: transport.id,
          profile: data.profile,
          maxIncomingBitrate,
        });
      } catch (error) {
        Logger.error(
          "Error setting producer transport network profile:",
          error,
        );
        respond(callback, { error: (error as Error).message });
      }
    },
  );

  socket.on(
    "restartIce",
    async (
      data: RestartIceData,
      callback: (response: RestartIceResponse | { error: string }) => void,
    ) => {
      try {
        if (!context.currentClient) {
          respond(callback, { error: "Not in a room" });
          return;
        }

        if (data?.transport !== "producer" && data?.transport !== "consumer") {
          respond(callback, { error: "Invalid transport" });
          return;
        }

        if (!takeToken(socket, "restartIce", RATE_LIMITS.iceRestart)) {
          respond(callback, {
            error: "Too many ICE restart requests; please retry shortly",
          });
          return;
        }

        const transport =
          data.transport === "producer"
            ? context.currentClient.producerTransport
            : context.currentClient.consumerTransport;

        if (data.transport === "producer" && context.currentClient.isObserver) {
          respond(callback, {
            error: "Watch-only attendees cannot restart producer ICE",
          });
          return;
        }

        if (!transport) {
          respond(callback, { error: "Transport not found" });
          return;
        }
        if (transport.closed) {
          respond(callback, { error: "Transport is closed" });
          return;
        }

        const transportId = normalizeTransportId(data?.transportId);
        if (data?.transportId !== undefined && !transportId) {
          respond(callback, { error: "Invalid transport ID" });
          return;
        }
        if (transportId && transport.id !== transportId) {
          respond(callback, { error: "Stale transport" });
          return;
        }

        const iceParameters = await transport.restartIce();
        respond(callback, { iceParameters });
      } catch (error) {
        Logger.error("Error restarting ICE:", error);
        respond(callback, { error: (error as Error).message });
      }
    },
  );
};
