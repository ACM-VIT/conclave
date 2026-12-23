import type { ChatMessage } from "../../types.js";

const MAX_RECORDED_MESSAGES = 500;
const MAX_RECORDED_TEXT_LENGTH = 2000;
const MAX_DEPARTED_SEATS = 200;

export type SeatedPerson = {
  userId: string;
  userKey: string;
  displayName: string;
};

export type RecordedAttachment = "image" | "gif" | "sticker" | "clip";

export type RecordedMessage = {
  id: string;
  sentAt: number;
  text: string;
  attachment: RecordedAttachment | null;
  author: SeatedPerson;
  recipient: SeatedPerson | null;
};

const attachmentOf = (message: ChatMessage): RecordedAttachment | null => {
  if (message.image) return "image";
  if (message.gif) return message.gif.kind ?? "gif";
  return null;
};

const typedTextOf = (message: ChatMessage): string => {
  if (message.content === (message.image?.fileName ?? message.gif?.title)) {
    return "";
  }
  return message.content.length > MAX_RECORDED_TEXT_LENGTH
    ? `${message.content.slice(0, MAX_RECORDED_TEXT_LENGTH).trimEnd()} [cut short]`
    : message.content;
};

const keepNewest = <Value>(entries: Map<string, Value>, limit: number): void => {
  for (const key of entries.keys()) {
    if (entries.size <= limit) return;
    entries.delete(key);
  }
};

export class ReportEvidence {
  readonly #messages = new Map<string, RecordedMessage>();
  readonly #departed = new Map<string, SeatedPerson>();

  recordMessage(message: ChatMessage, keyOf: (userId: string) => string): void {
    this.#messages.set(message.id, {
      id: message.id,
      sentAt: message.timestamp,
      text: typedTextOf(message),
      attachment: attachmentOf(message),
      author: {
        userId: message.userId,
        userKey: keyOf(message.userId),
        displayName: message.displayName,
      },
      recipient:
        message.isDirect && message.dmTargetUserId
          ? {
              userId: message.dmTargetUserId,
              userKey: keyOf(message.dmTargetUserId),
              displayName: message.dmTargetDisplayName ?? message.dmTargetUserId,
            }
          : null,
    });
    keepNewest(this.#messages, MAX_RECORDED_MESSAGES);
  }

  recordDeparture(person: SeatedPerson): void {
    this.#departed.delete(person.userId);
    this.#departed.set(person.userId, person);
    keepNewest(this.#departed, MAX_DEPARTED_SEATS);
  }

  messageSeenBy(messageId: string, readerKey: string): RecordedMessage | null {
    const message = this.#messages.get(messageId);
    if (!message) return null;
    if (!message.recipient) return message;
    return message.author.userKey === readerKey ||
      message.recipient.userKey === readerKey
      ? message
      : null;
  }

  departed(userId: string): SeatedPerson | null {
    return this.#departed.get(userId) ?? null;
  }

  clear(): void {
    this.#messages.clear();
    this.#departed.clear();
  }
}
