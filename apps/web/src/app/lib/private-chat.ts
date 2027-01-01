import { parseConclaveMention } from "./conclave-assistant";

export interface MentionableParticipant {
  userId: string;
  displayName: string;
  mentionToken: string;
}

const ADDRESSED_TO = /^(?:@+|\/dm\s+@*)(\S+)\s/i;
const TRAILING_PUNCTUATION = /[,:;.!?]+$/;

const normalizeMentionToken = (value: string): string =>
  value.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");

export const getMentionTokenForParticipant = (userId: string, displayName: string): string =>
  normalizeMentionToken(displayName) || normalizeMentionToken(userId.split("#")[0] ?? "");

export const findPrivateRecipient = (
  text: string,
  people: MentionableParticipant[],
): MentionableParticipant | null => {
  const name = text.trimStart().match(ADDRESSED_TO)?.[1];
  if (!name || parseConclaveMention(text) !== null) return null;
  const token = normalizeMentionToken(name.replace(TRAILING_PUNCTUATION, ""));
  return (token && people.find((person) => person.mentionToken === token)) || null;
};
