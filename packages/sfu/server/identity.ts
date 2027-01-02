import {
  isAccountKey,
  publicUserKey,
  type MeetingScope,
} from "@conclave/meeting-core/meeting-identity.server";
import { holdsEmailAddress, publicName, UNNAMED_GUEST, UNNAMED_PARTICIPANT } from "@conclave/meeting-core/public-name";
import { config } from "../config/config.js";
import { MAX_DISPLAY_NAME_LENGTH } from "./constants.js";

const MAX_USER_KEY_LENGTH = 320;
const MAX_SESSION_ID_LENGTH = 128;
const MAX_USER_ID_LENGTH = MAX_USER_KEY_LENGTH + MAX_SESSION_ID_LENGTH + 1;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

type NamedAccount = { email?: string; name?: string };

const isCutFromAddress = (name: string, whole: string | undefined): boolean => {
  const text = whole?.trim().replace(/\s+/g, " ").toLowerCase() ?? "";
  return (
    holdsEmailAddress(text) &&
    text.startsWith(name.toLowerCase()) &&
    (name.includes("@") || name.length >= text.slice(0, MAX_DISPLAY_NAME_LENGTH).trim().length)
  );
};

export const normalizeDisplayName = (value: string | undefined, account: NamedAccount): string => {
  const name = publicName(value).slice(0, MAX_DISPLAY_NAME_LENGTH).trim();
  return isCutFromAddress(name, account.email) || isCutFromAddress(name, account.name) ? "" : name;
};

// An account is keyed by its email. The join route never issues a guest key
// with an `@` in it, so an email that starts with `guest-` is still an account.
export const isGuestUserKey = (userKey?: string | null): boolean => {
  if (!userKey) return false;
  return userKey.startsWith("guest-") && !isAccountKey(userKey);
};

export const userKeyShownIn = (scope: MeetingScope, userKey: string): string =>
  publicUserKey(config.sfuSecret, scope, userKey);

/** The id of the seat a user key takes in one tab. Every participant sees it. */
export const seatIdOf = (userKey: string, sessionId: string): string =>
  `${userKey}#${sessionId}`;

export const buildUserIdentity = (
  user: { email?: string; userId?: string; name?: string; sessionId?: string },
  sessionId: string | undefined,
  socketId: string,
  displayNameOverride?: string,
): {
  userKey: string;
  sessionId: string;
  displayName: string;
} | null => {
  const email =
    typeof user?.email === "string"
      ? normalizeIdentityPart(user.email, MAX_USER_KEY_LENGTH)?.toLowerCase()
      : null;
  const tokenUserId =
    typeof user?.userId === "string"
      ? normalizeIdentityPart(user.userId, MAX_USER_KEY_LENGTH)
      : null;
  const baseId = email || tokenUserId;
  if (!baseId) {
    return null;
  }

  const effectiveSessionId =
    normalizeIdentityPart(user?.sessionId, MAX_SESSION_ID_LENGTH) ||
    normalizeIdentityPart(sessionId, MAX_SESSION_ID_LENGTH) ||
    normalizeIdentityPart(socketId, MAX_SESSION_ID_LENGTH);
  if (!effectiveSessionId) {
    return null;
  }
  if (seatIdOf(baseId, effectiveSessionId).length > MAX_USER_ID_LENGTH) {
    return null;
  }

  return {
    userKey: baseId,
    sessionId: effectiveSessionId,
    displayName:
      normalizeDisplayName(displayNameOverride, user) ||
      normalizeDisplayName(user?.name, user) ||
      (isGuestUserKey(baseId) ? UNNAMED_GUEST : UNNAMED_PARTICIPANT),
  };
};

const normalizeIdentityPart = (
  value: unknown,
  maxLength: number,
): string | null => {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (
    !normalized ||
    normalized.length > maxLength ||
    CONTROL_CHARACTER_PATTERN.test(normalized)
  ) {
    return null;
  }
  return normalized;
};
