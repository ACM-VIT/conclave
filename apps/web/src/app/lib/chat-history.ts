import { normalizeChatMessage } from "./chat-commands";
import { completeAssistantTasks, type AssistantChatMessage } from "./conclave-assistant";
import type { ChatMessage } from "./types";

const finishedAnswer = ({ reasoning, tasks }: AssistantChatMessage): Partial<AssistantChatMessage> => ({
  assistantStatus: "done",
  reasoningStatus: reasoning ? "done" : undefined,
  tasks: completeAssistantTasks(tasks),
  isMissingFromRoom: false,
});

const caughtUp = (shown: AssistantChatMessage, latest: ChatMessage): ChatMessage => ({
  ...shown,
  ...(shown.isAssistant ? finishedAnswer(shown) : {}),
  content: latest.content,
  reactions: latest.reactions?.length ? latest.reactions : undefined,
});

export const mergeChatHistory = (
  current: ChatMessage[],
  history: ChatMessage[],
  clearedIds: ReadonlySet<string> = new Set(),
): ChatMessage[] => {
  if (history.length === 0) return current;
  const merged = [...current];
  for (const entry of history) {
    if (entry.isDirect) continue;
    const { message } = normalizeChatMessage(entry);
    const { id, sendId } = message;
    const known = merged.findIndex((shown) => shown.id === id);
    if (known >= 0) {
      merged[known] = caughtUp(merged[known], message);
      continue;
    }
    const unconfirmed = sendId ? merged.findIndex((shown) => shown.sendId === sendId) : -1;
    if (clearedIds.has(id) || (sendId && clearedIds.has(sendId))) {
      if (unconfirmed >= 0) merged.splice(unconfirmed, 1);
      continue;
    }
    if (unconfirmed >= 0) {
      merged[unconfirmed] = {
        ...message,
        clientRenderKey: merged[unconfirmed].id,
      } as ChatMessage;
      continue;
    }
    merged.push({ ...message, isHistory: true });
  }
  return merged.sort((a, b) => a.timestamp - b.timestamp);
};
