import { createHmac } from "node:crypto";

export type MeetingScope = { clientId: string; roomId: string };

const PERSON_KEY_PREFIX = "person_";
const PERSON_KEY_PATTERN = /^person_[0-9a-f]{32}$/;

export const isAccountKey = (userKey: string): boolean => userKey.includes("@");

export const isPersonKey = (key: string): boolean => PERSON_KEY_PATTERN.test(key);

export const publicUserKey = (
  secret: string,
  { clientId, roomId }: MeetingScope,
  userKey: string,
): string => {
  if (!isAccountKey(userKey)) return userKey;
  const signingKey = createHmac("sha256", secret)
    .update("conclave-person-key-v1")
    .digest();
  const digest = createHmac("sha256", signingKey)
    .update(JSON.stringify([clientId, roomId, userKey.trim().toLowerCase()]))
    .digest("hex");
  return `${PERSON_KEY_PREFIX}${digest.slice(0, 32)}`;
};
