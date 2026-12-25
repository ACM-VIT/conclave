import { afterEach, describe, expect, it } from "vitest";
import { NO_HOST_LEFT_MESSAGE } from "../server/admin/controlPlane.js";
import { endRoomForEveryone } from "../server/endRoom.js";
import { forceDrainRooms } from "../server/serverShutdown.js";
import { config } from "../config/config.js";
import { closeRecordedCalls, letIn, person, sit, startSfu, type Seat, type Sfu } from "./support/recordedCall.js";

const ROOM = "abc-mnop-xyz";
const CHANNEL = `conclave:${ROOM}`;

afterEach(closeRecordedCalls);

const byAdmitting = (host: Seat) => (userId: string) => host.ask("admitUser", { userId });

const lastWords = (seat: Seat) => {
  const heard: string[] = [];
  for (const event of ["roomEnded", "roomClosed", "serverRestarting"]) {
    seat.socket.on(event, () => heard.push(event));
  }
  return new Promise<string[]>((resolve) => {
    seat.socket.once("disconnect", (reason) => resolve([...heard, reason]));
  });
};

const startCall = async () => {
  const sfu = await startSfu();
  const host = await sit(sfu, person("Ada", "ada@example.test"), { roomId: ROOM, sessionId: "ada", opens: true });
  await host.join();
  const member = await sit(sfu, person("Ben", "ben@example.test"), { roomId: ROOM, sessionId: "ben" });
  await letIn(host, member, byAdmitting(host));
  return { sfu, host, member };
};

const openWebinar = async (host: Seat): Promise<string> => {
  await host.ask("webinar:updateConfig", { enabled: true, publicAccess: true });
  return (await host.ask("webinar:generateLink")).slug;
};

const operatorEnds = (sfu: Sfu, body: object = {}) =>
  fetch(`${sfu.url}/admin/rooms/${ROOM}/end`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sfu-secret": config.sfuSecret, "x-sfu-client": "conclave" },
    body: JSON.stringify(body),
  });

describe("ending a call for everyone", () => {
  it.each([
    ["a host", async ({ host }: { host: Seat; sfu: Sfu }) => {
      expect(await host.ask("admin:endRoom", {})).toEqual({ success: true, roomId: ROOM, delayMs: 0 });
    }],
    ["an operator", async ({ sfu }: { host: Seat; sfu: Sfu }) => {
      expect((await operatorEnds(sfu)).status).toBe(200);
    }],
    ["the server, with no one left to host", async ({ sfu }: { host: Seat; sfu: Sfu }) => {
      endRoomForEveryone(sfu.io, sfu.state, sfu.state.rooms.get(CHANNEL)!, {
        message: NO_HOST_LEFT_MESSAGE, endedBy: "server",
      });
    }],
  ])("tells everyone before it cuts whoever stays, when %s ends it", async (_, end) => {
    const { sfu, host, member } = await startCall();
    const viewer = await sit(sfu, person("Eve"), { roomId: await openWebinar(host), sessionId: "eve", watches: true });
    await viewer.join();
    const knocking = await sit(sfu, person("Kim", "kim@example.test"), { roomId: ROOM, sessionId: "kim" });
    expect((await knocking.join()).status).toBe("waiting");

    const everyone = [host, member, viewer, knocking].map(lastWords);
    await end({ host, sfu });

    for (const heard of await Promise.all(everyone)) {
      expect(heard).toEqual(["roomEnded", "roomClosed", "io server disconnect"]);
    }
    expect(sfu.state.rooms.size).toBe(0);
  });

  it("keeps a delayed end's promise to those who stay, and lets no one in meanwhile", async () => {
    const { sfu, host, member } = await startCall();
    const cut = lastWords(member);
    const asked = Date.now();
    await host.ask("admin:endRoom", { message: "Back at three", delayMs: 900 });
    await member.heard("roomEnded");
    host.leave();

    const knocking = await sit(sfu, person("Kim", "kim@example.test"), { roomId: ROOM, sessionId: "kim", opens: true });
    const late = await knocking.tell("joinRoom", { roomId: ROOM, sessionId: "kim" }) as { error?: string };
    expect(late.error).toBe("Back at three");
    expect(member.socket.connected).toBe(true);

    expect(await cut).toEqual(["roomEnded", "roomClosed", "io server disconnect"]);
    expect(Date.now() - asked).toBeGreaterThanOrEqual(890);
  });

  it("still ends for everyone when the server shuts down before the ended call closes", async () => {
    const { sfu, host, member } = await startCall();
    const cut = lastWords(member);
    await host.ask("admin:endRoom", { delayMs: 30_000 });
    await forceDrainRooms(sfu.state, sfu.io, { message: "Restarting", noticeMs: 0 });
    expect((await cut)[0]).toBe("roomEnded");
    expect(member.socket.connected).toBe(false);
    expect(sfu.state.rooms.size).toBe(0);
  });
});
