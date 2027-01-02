import { HAS_TO_ASK_TO_JOIN } from "@conclave/meeting-core/host-commands";
import type { Client } from "../../config/classes/Client.js";
import type { Room } from "../../config/classes/Room.js";
import { getSocketAuthUser } from "../socket/auth.js";

export const SUPER_ADMIN_REMOVAL_ERROR = "Super admins cannot be removed";
export const OWNER_REMOVAL_ERROR = "The meeting's owner can't be removed.";
export const OWNER_DEMOTION_ERROR = "The meeting's owner stays a host.";
export const OWNER_TRANSFER_ERROR = "Only the meeting's owner can hand it over.";
export const NO_ONE_ADMITTED = {
  success: false as const,
  code: HAS_TO_ASK_TO_JOIN,
  error: "No one was let in. A guest who is not in the meeting has to ask to join first.",
};

// A host's admission or stage invite that the room's decision record could
// not keep, because it holds only refusals. Nothing changed.
export const DECISION_RECORD_FULL = "DECISION_RECORD_FULL";
export const decisionRecordFull = (action: "admit" | "invite") => ({
  success: false as const,
  code: DECISION_RECORD_FULL,
  error:
    action === "invite"
      ? "Couldn't invite: this meeting has reached its limit of host decisions."
      : "Couldn't admit: this meeting has reached its limit of host decisions.",
});

export const isSuperAdminClient = (client: Client | undefined): boolean => {
  if (!client) return false;
  const user = getSocketAuthUser(client.socket);
  // Older join tokens identify the verified email allowlist via isForcedHost.
  // Room creation and host promotion must never confer this protection.
  return user?.isSuperAdmin === true || user?.isForcedHost === true;
};

export const includesSuperAdminUserKey = (
  room: Room,
  userKeys: string[],
): boolean => {
  const keys = new Set(userKeys);
  for (const client of room.clients.values()) {
    const userKey = room.userKeysById.get(client.id);
    if (userKey && keys.has(userKey) && isSuperAdminClient(client)) {
      return true;
    }
  }
  return false;
};
