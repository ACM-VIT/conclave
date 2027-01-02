import type { Client } from "../../../config/classes/Client.js";
import type { Room } from "../../../config/classes/Room.js";
import type { ChatHistorySnapshot, ChatMessage } from "../../../types.js";
import { isOnStage } from "../stageChannel.js";

const asReadBy =
  (client: Client) =>
  ({ sendId, ...message }: ChatMessage): ChatMessage =>
    sendId && message.userId === client.id ? { ...message, sendId } : message;

export const emitChatHistorySnapshot = (client: Client, room: Room): void => {
  if (!isOnStage(client)) return;
  client.socket.emit("chatHistorySnapshot", {
    messages: room.getChatHistorySnapshot().map(asReadBy(client)),
    roomId: room.id,
  } satisfies ChatHistorySnapshot);
};
