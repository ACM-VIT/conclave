const CONCLAVE_MENTION_PATTERN = /(^|\s)@conclave\b/i;
const AT_DIRECT_MESSAGE_PATTERN = /^@(\S+)\s+([\s\S]+)$/;
const DM_COMMAND_PATTERN = /^\/dm\s+(\S+)\s+([\s\S]+)$/i;
const TRAILING_MENTION_PUNCTUATION_PATTERN = /[,:;.!?]+$/;
const DIRECT_MESSAGE_USAGE_ERROR =
  "Use private messages as @username <message> or /dm <username> <message>.";

export type ChatDestination =
  | { kind: "room" }
  | { kind: "publicAssistant" }
  | { kind: "directMessage"; targetToken: string; messageBody: string }
  | { kind: "malformedDirectMessage"; error: string };

export const parseChatDestination = (content: string): ChatDestination => {
  const trimmed = content.trim();
  if (CONCLAVE_MENTION_PATTERN.test(trimmed)) return { kind: "publicAssistant" };

  const isAtDirectMessage = trimmed.startsWith("@");
  const isDmCommand = /^\/dm\b/i.test(trimmed);
  if (!isAtDirectMessage && !isDmCommand) return { kind: "room" };

  const match = trimmed.match(isAtDirectMessage ? AT_DIRECT_MESSAGE_PATTERN : DM_COMMAND_PATTERN);
  const targetToken = (match?.[1] ?? "")
    .trim()
    .replace(/^@+/, "")
    .replace(TRAILING_MENTION_PUNCTUATION_PATTERN, "");
  const messageBody = match?.[2]?.trim() ?? "";
  if (!targetToken || !messageBody) {
    return { kind: "malformedDirectMessage", error: DIRECT_MESSAGE_USAGE_ERROR };
  }
  return { kind: "directMessage", targetToken, messageBody };
};

export type ChatPerson = { userId: string; displayName: string };

export const normalizeLookupToken = (value: string): string =>
  value.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");

const personKeyOf = (userId: string): string =>
  normalizeLookupToken(userId.split("#")[0] || userId);

const WAYS_TO_ADDRESS: Array<(person: ChatPerson) => string> = [
  ({ userId }) => normalizeLookupToken(userId),
  ({ userId }) => personKeyOf(userId),
  ({ displayName }) => normalizeLookupToken(displayName),
];

export const isSamePerson = (userId: string, otherUserId: string): boolean =>
  personKeyOf(userId) === personKeyOf(otherUserId);

export const resolveDirectMessageTarget = (
  people: ChatPerson[],
  senderUserId: string,
  targetToken: string,
): ChatPerson | { error: string } => {
  const token = normalizeLookupToken(targetToken);
  if (!token) return { error: "Invalid private message target." };
  for (const addressOf of WAYS_TO_ADDRESS) {
    const [match, ...others] = people.filter((person) => addressOf(person) === token);
    if (!match) continue;
    if (others.length > 0) {
      return { error: `Multiple users match "${targetToken}". Use a more specific username.` };
    }
    if (isSamePerson(match.userId, senderUserId)) {
      return { error: "You cannot private message yourself." };
    }
    return { userId: match.userId, displayName: match.displayName };
  }
  return { error: `User "${targetToken}" not found for private message.` };
};
