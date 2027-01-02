import type { Socket } from "socket.io";
import type { Client } from "../../config/classes/Client.js";

export const isOnStage = (client: Client): boolean => !client.isObserver;

export const stageChannelOf = (channelId: string): string =>
  `stage/${Buffer.from(channelId, "utf16le").toString("base64url")}`;

export const joinRoomChannels = async (socket: Socket, client: Client, channelId: string): Promise<void> => {
  const stage = stageChannelOf(channelId);
  await Promise.all([socket.join(channelId), isOnStage(client) ? socket.join(stage) : socket.leave(stage)]);
};

export const leaveRoomChannels = async (socket: Socket, channelId: string): Promise<void> => {
  await Promise.all([socket.leave(channelId), socket.leave(stageChannelOf(channelId))]);
};
