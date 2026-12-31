import { describe, expect, it } from "vitest";
import { joinRejectedSchema, waitingRoomStatusSchema } from "../src/waiting-room";

const status = { roomId: "abc-mnop-xyz", message: "A host is available to let you in.", hostPresent: true };

describe("what someone waiting is told about the host", () => {
  it("is a name, or that there is none", () => {
    for (const hostName of ["Samuel", null]) {
      expect(waitingRoomStatusSchema.parse({ ...status, hostName })).toEqual({ ...status, hostName });
      expect(joinRejectedSchema.parse({ roomId: status.roomId, hostName })).toEqual({ roomId: status.roomId, hostName });
    }
  });

  it.each(["", "   ", "samuel@example.com", "Samuel samuel@example.com", "x".repeat(81)])(
    "is never %j",
    (hostName) => {
      expect(waitingRoomStatusSchema.safeParse({ ...status, hostName }).success).toBe(false);
      expect(joinRejectedSchema.safeParse({ roomId: status.roomId, hostName }).success).toBe(false);
    },
  );

  it("drops anything else the server might add", () => {
    const sent = { ...status, hostName: "Samuel", hostUserId: "person_1#tab", people: ["Amara"] };
    expect(waitingRoomStatusSchema.parse(sent)).toEqual({ ...status, hostName: "Samuel" });
  });
});
