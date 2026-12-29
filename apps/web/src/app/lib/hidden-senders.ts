export type HiddenSenders = ReadonlySet<string>;

const personOf = (userId: string): string => userId.split("#")[0] || userId;

export const isHiddenSender = (
  hidden: HiddenSenders,
  userId: string,
): boolean => hidden.has(personOf(userId));

export const withSenderHidden = (
  hidden: HiddenSenders,
  userId: string,
): HiddenSenders => new Set([...hidden, personOf(userId)]);

export const withSenderShown = (
  hidden: HiddenSenders,
  userId: string,
): HiddenSenders =>
  new Set([...hidden].filter((person) => person !== personOf(userId)));

export const messagesFromShownSenders = <
  Message extends { userId: string; replyTo?: { userId: string } },
>(
  hidden: HiddenSenders,
  messages: Message[],
): Message[] =>
  hidden.size === 0
    ? messages
    : messages
        .filter((message) => !isHiddenSender(hidden, message.userId))
        .map((message) =>
          message.replyTo && isHiddenSender(hidden, message.replyTo.userId)
            ? { ...message, replyTo: undefined }
            : message,
        );
