import { describe, expect, it } from "vitest";
import { config } from "../config/config.js";
import { readDirectUrl } from "../config/directUrl.js";
import { createRoomRegistry } from "../server/roomRegistry.js";

const ROOM = { channelId: "conclave:room-1", clientId: "conclave", roomId: "room-1" };

describe("an SFU's direct address", () => {
  it.each([
    [undefined, ""],
    ["  ", ""],
    ["https://sfu-a-direct.example", "https://sfu-a-direct.example"],
    [" https://SFU-A-direct.example/ ", "https://sfu-a-direct.example"],
    ["http://localhost:4733", "http://localhost:4733"],
  ])("is read from %j as %j", (value, url) => {
    expect(readDirectUrl(value)).toBe(url);
  });

  it.each([
    "sfu-a-direct.example",
    "http://sfu-a-direct.example",
    "https://sfu-a-direct.example/socket",
    "https://user:pass@sfu-a-direct.example",
    "wss://sfu-a-direct.example",
  ])("stops the server from starting when it is %j", (value) => {
    expect(() => readDirectUrl(value)).toThrow("SFU_DIRECT_URL must be an https origin");
  });

  it("goes into the record of every room this server takes, and is left out without one", async () => {
    const take = async (instanceDirectUrl: string) => {
      const registry = createRoomRegistry({ ...config, socket: { ...config.socket, redisUrl: "" }, instanceDirectUrl });
      const placed = await registry.reservePlacement(ROOM);
      const placement = await registry.getAssignment(ROOM.channelId);
      const claimed = await registry.claimRoom(ROOM);
      expect([placed.ok, claimed.ok]).toEqual([true, true]);
      return [placement?.directUrl, (await registry.getAssignment(ROOM.channelId))?.directUrl];
    };
    expect(await take("https://a-direct.example")).toEqual(["https://a-direct.example", "https://a-direct.example"]);
    expect(await take("")).toEqual([undefined, undefined]);
  });
});
