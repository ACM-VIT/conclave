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
