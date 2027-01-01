import { normalizeChatMessage } from "./chat-commands";
import type { AssistantChatMessage } from "./conclave-assistant";
import { isUnconfirmedMessage } from "./public-chat";
import type { ChatMessage } from "./types";

const isReceiptOf = (received: ChatMessage, sent: ChatMessage): boolean =>
  isUnconfirmedMessage(sent) &&
  sent.userId === received.userId &&
  sent.content === received.content &&
  sent.gif?.url === received.gif?.url &&
  sent.image?.id === received.image?.id &&
  sent.replyTo?.id === received.replyTo?.id;

const caughtUp = (message: ChatMessage, latest: ChatMessage): ChatMessage => {
  const reactions = latest.reactions?.length ? latest.reactions : undefined;
  const { isMissingFromRoom } = message as AssistantChatMessage;
  if (message.reactions === reactions && !isMissingFromRoom) return message;
  return { ...message, reactions, isMissingFromRoom: false } as ChatMessage;
};

export const mergeChatHistory = (
  current: ChatMessage[],
  history: ChatMessage[],
  clearedIds: ReadonlySet<string> = new Set(),
): ChatMessage[] => {
  if (history.length === 0) return current;
  const merged = [...current];
  for (const entry of history) {
    if (entry.isDirect || clearedIds.has(entry.id)) continue;
    const { message } = normalizeChatMessage(entry);
    const known = merged.findIndex(({ id }) => id === message.id);
    if (known >= 0) {
      merged[known] = caughtUp(merged[known], message);
      continue;
    }
    const sent = merged.findIndex((mine) => isReceiptOf(message, mine));
    if (sent >= 0) {
      merged[sent] = {
        ...message,
        clientRenderKey: merged[sent].id,
      } as ChatMessage;
      continue;
    }
    merged.push({ ...message, isHistory: true });
  }
  return merged.sort((a, b) => a.timestamp - b.timestamp);
};
