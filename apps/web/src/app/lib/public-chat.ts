import type { ChatMessage } from "./types";

const UNCONFIRMED_ID_PREFIX = "optimistic-";

export const unconfirmedMessageId = (): string =>
  `${UNCONFIRMED_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const isConfirmedPublicMessage = (message: ChatMessage): boolean =>
  !message.isDirect &&
  message.userId !== "system" &&
  !message.id.startsWith(UNCONFIRMED_ID_PREFIX);

export const publicChatOnly = (messages: ChatMessage[]): ChatMessage[] =>
  messages.filter(isConfirmedPublicMessage);
