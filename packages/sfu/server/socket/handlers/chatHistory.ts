import type { Client } from "../../../config/classes/Client.js";
import type { Room } from "../../../config/classes/Room.js";
import type { ChatHistorySnapshot } from "../../../types.js";

const readsPublicChat = (client: Client): boolean => !client.isObserver;

export const emitChatHistorySnapshot = (client: Client, room: Room): void => {
  if (!readsPublicChat(client)) return;
  client.socket.emit("chatHistorySnapshot", {
    messages: room.getChatHistorySnapshot(),
    roomId: room.id,
  } satisfies ChatHistorySnapshot);
};
