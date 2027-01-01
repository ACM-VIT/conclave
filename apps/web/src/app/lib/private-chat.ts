import {
  normalizeLookupToken,
  parseChatDestination,
  resolveDirectMessageTarget,
  type ChatPerson,
} from "@conclave/meeting-core/chat-destination";

export const findPrivateRecipient = (
  text: string,
  people: ChatPerson[],
  senderUserId: string,
): ChatPerson | null => {
  const destination = parseChatDestination(/\s$/.test(text) ? `${text}…` : text);
  if (destination.kind !== "directMessage") return null;
  const target = resolveDirectMessageTarget(people, senderUserId, destination.targetToken);
  return "error" in target ? null : target;
};

export const mentionTokenFor = (
  { userId, displayName }: ChatPerson,
  people: ChatPerson[],
  senderUserId: string,
): string | undefined =>
  [displayName, userId.split("#")[0] ?? "", userId]
    .map(normalizeLookupToken)
    .find((token) => findPrivateRecipient(`@${token} `, people, senderUserId)?.userId === userId);
