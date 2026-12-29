import { createHmac } from "node:crypto";
import { config } from "../../config/config.js";

export const signedAnswer = (packet: Record<string, unknown>) => ({
  ...packet,
  signature: createHmac("sha256", config.sfuSecret)
    .update(JSON.stringify({
      id: packet.id,
      roomId: packet.roomId,
      channelId: packet.channelId,
      requesterUserId: packet.requesterUserId,
      questionMessageId: packet.questionMessageId,
      content: packet.content,
      done: packet.done,
      timestamp: packet.timestamp,
      expiresAt: packet.expiresAt,
    }))
    .digest("base64url"),
});
