import { Admin } from "../../../config/classes/Admin.js";
import { config } from "../../../config/config.js";
import { canonicalizeClientId } from "../../clientIds.js";
import { MAX_DISPLAY_NAME_LENGTH } from "../../constants.js";
import { normalizeDisplayName } from "../../identity.js";
import { tellWaitingWhoHosts } from "../../waitingRoom.js";
import { getSocketAuthUser } from "../auth.js";
import type { ConnectionContext } from "../context.js";
import { RATE_LIMITS, takeToken } from "../rateLimit.js";
import { respond } from "./ack.js";

export const registerDisplayNameHandlers = (
  context: ConnectionContext,
): void => {
  const { socket, io } = context;

  socket.on(
    "updateDisplayName",
    (
      data: { displayName?: string },
      callback: (
        response:
          | { success: boolean; displayName: string }
          | { error: string },
      ) => void,
    ) => {
      try {
        if (!context.currentClient || !context.currentRoom) {
          respond(callback, { error: "Not in a room" });
          return;
        }
        if (context.currentClient.isObserver) {
          respond(callback, {
            error: "Watch-only attendees cannot update display names",
          });
          return;
        }

        if (!takeToken(socket, "updateDisplayName", RATE_LIMITS.displayName)) {
          respond(callback, {
            error: "You are changing your display name too quickly",
          });
          return;
        }

        const user = getSocketAuthUser(socket);
        const clientId = canonicalizeClientId(
          typeof user?.clientId === "string" ? user.clientId : "default",
        );
        const clientPolicy =
          config.clientPolicies[clientId] ?? config.clientPolicies.default;
        const canUpdateDisplayName =
          clientPolicy.allowDisplayNameUpdate ||
          context.currentClient instanceof Admin;

        if (!canUpdateDisplayName) {
          respond(callback, { error: "Display name updates are disabled" });
          return;
        }

        const displayName = normalizeDisplayName(data.displayName, user ?? {});
        if (!displayName) {
          respond(callback, { error: "Display name cannot be empty" });
          return;
        }

        if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
          respond(callback, { error: "Display name too long" });
          return;
        }

        if (!context.currentUserKey) {
          respond(callback, { error: "Missing user identity" });
          return;
        }

        const updatedUserIds = context.currentRoom.updateDisplayName(
          context.currentUserKey,
          displayName,
        );
        tellWaitingWhoHosts(context.currentRoom);

        for (const userId of updatedUserIds) {
          const client = context.currentRoom.getClient(userId);
          if (!client || client.isObserver) continue;
          io.to(context.currentRoom.channelId).emit("displayNameUpdated", {
            userId,
            displayName,
            roomId: context.currentRoom.id,
          });
        }

        respond(callback, { success: true, displayName });
      } catch (error) {
        respond(callback, { error: (error as Error).message });
      }
    },
  );
};
