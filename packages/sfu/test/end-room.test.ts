import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_HOST_LEFT_MESSAGE } from "../server/admin/controlPlane.js";
import { endRoomForEveryone } from "../server/endRoom.js";
import { forceDrainRooms } from "../server/serverShutdown.js";
import { ROOM_RECOVERY_PASS_TTL_MS } from "../server/roomRecoveryPass.js";
import { config } from "../config/config.js";
import { closeRecordedCalls, durable, letIn, person, sit, startSfu, type Seat, type Sfu } from "./support/recordedCall.js";

const ROOM = "abc-mnop-xyz";
const CHANNEL = `conclave:${ROOM}`;
const ENDED = "This meeting has been ended by the host.";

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

const startCall = async (stores = durable()) => {
  const sfu = await startSfu(stores);
  const host = await sit(sfu, person("Ada", "ada@example.test"), { roomId: ROOM, sessionId: "ada", opens: true });
  const hosting = await host.join();
  const member = await sit(sfu, person("Ben", "ben@example.test"), { roomId: ROOM, sessionId: "ben" });
  const inCall = await letIn(host, member, byAdmitting(host));
  return { sfu, host, member, hostPass: hosting.roomRecoveryPass, memberPass: inCall.roomRecoveryPass };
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

const rejoin = async (
  sfu: Sfu,
  who: string,
  { pass, ...options }: { pass?: string; opens?: boolean; watches?: boolean; roomId?: string } = {},
) => {
  const back = await sit(sfu, person(who, `${who}@example.test`), {
    roomId: ROOM,
    sessionId: who,
    claims: options.watches ? {} : { allowRoomCreation: true },
    ...options,
  });
  return back.tell("joinRoom", {
    roomId: options.roomId ?? ROOM,
    sessionId: who,
    ...(pass ? { roomRecoveryPass: pass } : {}),
  });
};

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

  it("tells someone still waiting to be let in, though everyone in the call has already left", async () => {
    const { sfu, host, member } = await startCall();
    const knocking = await sit(sfu, person("Kim", "kim@example.test"), { roomId: ROOM, sessionId: "kim" });
    expect((await knocking.join()).status).toBe("waiting");
    for (const seat of [host, member]) seat.socket.on("roomEnded", seat.leave);

    const cut = lastWords(knocking);
    await host.tell("admin:endRoom", { delayMs: 30_000 }).catch(() => undefined);

    expect(await knocking.heard("roomEnded")).toMatchObject({ message: ENDED });
    expect(await knocking.heard("roomClosed")).toEqual({ roomId: ROOM, reason: ENDED });
    await expect.poll(() => knocking.socket.connected).toBe(false);
    expect(await cut).toEqual(["roomEnded", "roomClosed", "io server disconnect"]);
  });

  it("keeps a delayed end's promise to those who stay, and lets no one in meanwhile", async () => {
    const { sfu, host, member } = await startCall();
    const cut = lastWords(member);
    const asked = Date.now();
    await host.ask("admin:endRoom", { message: "Back at three", delayMs: 900 });
    await member.heard("roomEnded");
    expect((await operatorEnds(sfu, { message: "End now" })).status).toBe(200);
    host.leave();

    const late = await rejoin(sfu, "kim", { opens: true });
    expect(late).toMatchObject({ error: "Back at three", roomEnded: { message: "Back at three" } });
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

  it("cancels the scheduled close when the ended call empties early", async () => {
    const { sfu, host, member } = await startCall();
    const delayMs = 28_765;
    const schedule = vi.spyOn(globalThis, "setTimeout");
    const cancel = vi.spyOn(globalThis, "clearTimeout");
    try {
      await host.ask("admin:endRoom", { delayMs });
      const slot = schedule.mock.calls.findIndex(([, delay]) => delay === delayMs);
      expect(slot).toBeGreaterThanOrEqual(0);
      const timer = schedule.mock.results[slot]?.value as NodeJS.Timeout;
      host.leave();
      member.leave();
      await expect.poll(() => sfu.state.rooms.size).toBe(0);
      expect(cancel).toHaveBeenCalledWith(timer);
      expect(timer.hasRef()).toBe(false);
    } finally {
      schedule.mockRestore();
      cancel.mockRestore();
    }
  });
});

describe("someone whose connection dropped as the call ended", () => {
  const dropThenEnd = async (dropped: "host" | "member") => {
    const call = await startCall();
    call[dropped].socket.io.engine.close();
    expect((await operatorEnds(call.sfu)).status).toBe(200);
    expect(call.sfu.state.rooms.size).toBe(0);
    return call;
  };

  it("is told it ended instead of reopening it alone, though their link may open the code", async () => {
    const { sfu, memberPass } = await dropThenEnd("member");
    const back = await rejoin(sfu, "ben", { pass: memberPass });
    expect(back).toMatchObject({ error: ENDED, roomEnded: { roomId: ROOM, message: ENDED } });
    expect(sfu.state.rooms.size).toBe(0);
  });

  it("is told so as a host too, and can still open the code again on purpose", async () => {
    const { sfu, hostPass } = await dropThenEnd("host");
    const back = await rejoin(sfu, "ada", { pass: hostPass, opens: true });
    expect(back).toMatchObject({ roomEnded: { endedBy: "operator" } });
    expect(sfu.state.rooms.size).toBe(0);

    expect((await rejoin(sfu, "ada", { opens: true })).status).toBe("joined");
    expect(sfu.state.rooms.size).toBe(1);
  });

  it("is told so when the call ends while their rejoin is still being answered", async () => {
    const { sfu, member, memberPass } = await startCall();
    member.socket.io.engine.close();
    const registry = sfu.state.roomRegistry;
    const renew = registry.renewRoom.bind(registry);
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const renewing = vi.spyOn(registry, "renewRoom").mockImplementation(async (room) => {
      await held;
      return renew(room);
    });

    const back = rejoin(sfu, "ben", { pass: memberPass });
    await expect.poll(() => renewing.mock.calls.length).toBe(1);
    expect((await operatorEnds(sfu)).status).toBe(200);
    release();

    expect(await back).toMatchObject({ error: ENDED, roomEnded: { roomId: ROOM } });
    expect(sfu.state.rooms.size).toBe(0);
  });

  it("is told so when the call had moved to another server without them before it ended", async () => {
    const stores = durable();
    const { hostPass, memberPass } = await startCall(stores);
    const next = await startSfu(stores);
    expect((await rejoin(next, "ada", { pass: hostPass, opens: true })).status).toBe("joined");
    expect((await operatorEnds(next)).status).toBe(200);

    expect(await rejoin(next, "ben", { pass: memberPass })).toMatchObject({ roomEnded: { roomId: ROOM } });
    expect(next.state.rooms.size).toBe(0);
  });

  it("gets a later call back on a server that remembers an earlier one ending", async () => {
    const stores = durable();
    const { sfu } = await startCall(stores);
    expect((await operatorEnds(sfu)).status).toBe(200);
    const later = await startCall(stores);
    const { issuedAtMs, ...claims } = jwt.decode(later.hostPass) as { issuedAtMs: number };
    const signedByASlowClock = jwt.sign({ ...claims, issuedAtMs: issuedAtMs - 30_000 }, config.sfuSecret);

    expect((await rejoin(sfu, "ada", { pass: signedByASlowClock, opens: true })).status).toBe("joined");
  });

  it("does not report an older end after a newer call on another SFU closes normally", async () => {
    const stores = durable();
    const { sfu } = await startCall(stores);
    expect((await operatorEnds(sfu, { message: "The first call ended" })).status).toBe(200);
    const next = await startCall(stores);
    next.host.leave();
    next.member.leave();
    await expect.poll(() => next.sfu.state.rooms.size).toBe(0);

    const visitor = await sit(sfu, person("Kim", "kim@example.test"), { roomId: ROOM, sessionId: "kim" });
    expect(await visitor.tell("joinRoom", { roomId: ROOM, sessionId: "kim" })).toEqual({ error: "No room found." });
  });

  it("still says the call ended after someone fails to open the code again", async () => {
    const stores = durable();
    const { sfu, memberPass } = await startCall(stores);
    expect((await operatorEnds(sfu, { message: "The first call ended" })).status).toBe(200);
    const other = await startSfu(stores);
    vi.spyOn(other.state.roomRegistry, "renewRoom").mockRejectedValue(new Error("the registry is away"));
    expect(await rejoin(other, "ada", { opens: true })).toHaveProperty("error");
    expect(other.state.rooms.size).toBe(0);

    expect(await rejoin(sfu, "ben", { pass: memberPass })).toMatchObject({
      error: "The first call ended",
      roomEnded: { message: "The first call ended" },
    });
  });

  it("lets a fresh host open the code when another call opens and ends during assignment lookup", async () => {
    const sfu = await startSfu();
    const registry = sfu.state.roomRegistry;
    const assignment = registry.getAssignment.bind(registry);
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const lookup = vi.spyOn(registry, "getAssignment").mockImplementationOnce(async (channelId) => {
      await held;
      return assignment(channelId);
    });
    const fresh = rejoin(sfu, "bob", { opens: true });
    try {
      await expect.poll(() => lookup.mock.calls.length).toBe(1);
      expect((await rejoin(sfu, "ada", { opens: true })).status).toBe("joined");
      expect((await operatorEnds(sfu, { message: "The first call ended" })).status).toBe(200);
    } finally {
      release();
    }
    expect(await fresh).toMatchObject({ status: "joined" });
  });

  it("is told so in a webinar audience, while a link that never ran says only that it is not live", async () => {
    const { sfu, host } = await startCall();
    const slug = await openWebinar(host);
    const viewer = await sit(sfu, person("Eve"), { roomId: slug, sessionId: "eve", watches: true });
    await viewer.join();
    viewer.socket.io.engine.close();
    await host.ask("admin:endRoom", {});
    await expect.poll(() => sfu.state.rooms.size).toBe(0);

    expect(await rejoin(sfu, "eve", { roomId: slug, watches: true })).toMatchObject({
      error: "Webinar is not live.", roomEnded: { message: ENDED },
    });
    expect(await rejoin(sfu, "eve", { roomId: "another-link", watches: true })).toEqual({
      error: "Webinar is not live.",
    });
  });

  it("hears about the webinar they watched when another room used the same link before", async () => {
    const sfu = await startSfu();
    const present = async (roomId: string, message: string) => {
      const host = await sit(sfu, person("Ada", "ada@example.test"), { roomId, sessionId: roomId, opens: true });
      await host.join();
      await host.ask("webinar:updateConfig", { enabled: true, publicAccess: true, linkSlug: "town-hall" });
      await host.ask("admin:endRoom", { message });
      await expect.poll(() => sfu.state.rooms.size).toBe(0);
    };
    await present("abc-mnop-xyz", "See you in part two");
    await present("def-qrst-uvw", "That was part two");

    expect(await rejoin(sfu, "eve", { roomId: "town-hall", watches: true })).toMatchObject({
      roomEnded: { roomId: "def-qrst-uvw", message: "That was part two" },
    });
  });

  it("forgets a webinar's goodbye when another room uses the link and disables it", async () => {
    const { sfu, host } = await startCall();
    const useLink = { enabled: true, publicAccess: true, linkSlug: "town-hall" };
    await host.ask("webinar:updateConfig", useLink);
    expect((await operatorEnds(sfu, { message: "The first webinar ended" })).status).toBe(200);

    const later = await sit(sfu, person("Kim", "kim@example.test"), {
      roomId: "def-qrst-uvw", sessionId: "kim", opens: true,
    });
    await later.join();
    await later.ask("webinar:updateConfig", useLink);
    await later.ask("webinar:updateConfig", { enabled: false });
    expect(await rejoin(sfu, "eve", { roomId: "town-hall", watches: true })).toEqual({ error: "Webinar is not live." });
  });

  it("forgets a webinar's goodbye once recovery passes expire", async () => {
    const { sfu, host } = await startCall();
    const slug = await openWebinar(host);
    expect((await operatorEnds(sfu)).status).toBe(200);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + ROOM_RECOVERY_PASS_TTL_MS + 1);
    try {
      expect(await rejoin(sfu, "eve", { roomId: slug, watches: true })).toEqual({ error: "Webinar is not live." });
    } finally {
      vi.restoreAllMocks();
    }
  });
});
