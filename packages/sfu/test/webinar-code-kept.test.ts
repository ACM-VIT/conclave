import { afterEach, describe, expect, it, vi } from "vitest";
import { updateWebinar, webinarById } from "../server/controlPlane/webinarCommands.js";
import { done } from "../server/controlPlane/model.js";
import type { ControlPlaneStore } from "../server/controlPlane/store.js";
import { cleanupRoom } from "../server/rooms.js";
import { RoomLeaseExpiredError } from "../server/roomRegistry.js";
import { closeRecordedCalls, durable, sit, startSfu, type Durable, type Sfu } from "./support/recordedCall.js";
import {
  account,
  CODE,
  drain,
  hostOf,
  loseConnection,
  moveToAudience,
  NEEDS_CODE,
  ROOM,
  scheduled,
  speak,
  watch,
  WATCHING,
  webinar,
  WRONG_CODE,
} from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

afterEach(closeRecordedCalls);

const LIVE = "live-code";
const LOCKED = { error: "Webinar is locked." };
const operator = { email: null, isAdmin: true };

const editSchedule = async (stores: Durable, id: string, patch: Parameters<typeof updateWebinar>[1]) => {
  const saved = await stores.schedule.commit(updateWebinar(id, patch, operator));
  if (!saved.ok) throw new Error(saved.message);
};

const holdable = () => {
  let gate: { opened: Promise<unknown>; reached: () => void } | null = null;
  return {
    through: async <T>(write: () => Promise<T>): Promise<T> => {
      const held = gate;
      held?.reached();
      await held?.opened;
      return write();
    },
    hold: () => {
      let open!: () => void;
      let fail!: (reason: Error) => void;
      let reached!: () => void;
      const waiting = new Promise<void>((resolve) => (reached = resolve));
      const opened = new Promise<void>((resolve, reject) => {
        open = () => ((gate = null), resolve());
        fail = (reason) => ((gate = null), reject(reason));
      });
      gate = { opened, reached };
      return { waiting, open, fail };
    },
  };
};

const slowToSave = async () => {
  const stores = durable();
  const { through, hold } = holdable();
  const sfu = await startSfu({
    ...stores,
    recovery: { ...stores.recovery, write: (...record) => through(() => stores.recovery.write(...record)) },
  });
  const host = await hostOf(sfu, ROOM);
  await host.ask("webinar:updateConfig", { enabled: true });
  return { stores, sfu, host, hold };
};

const twoSfus = async (stores: Durable = durable()) => ({
  stores,
  first: await startSfu(stores),
  second: await startSfu(stores),
});

const answers = async (sfu: Sfu, slug: string, name: string, codes: Array<string | undefined>) => {
  const given = [];
  for (const code of codes) given.push((await watch(sfu, slug, name, code)).answer);
  return given;
};

describe("a code the host saved during the webinar, once another SFU recovers the room", () => {
  it("is still asked of everybody who opens the link", async () => {
    const { stores, first, second } = await twoSfus();
    const { roomId, linkSlug } = await scheduled(stores);
    const before = await hostOf(first, roomId);
    await before.ask("webinar:updateConfig", { inviteCode: LIVE });
    await drain(first);

    const host = await hostOf(second, roomId);

    expect(await host.ask("webinar:getConfig")).toMatchObject({ requiresInviteCode: true });
    expect(await answers(second, linkSlug, "Eve", [undefined, "nope", LIVE])).toMatchObject([NEEDS_CODE, WRONG_CODE, WATCHING]);
  });

  it("replaces the one from the schedule, and stays off when the host turned it off", async () => {
    const { stores, first, second } = await twoSfus();
    const { roomId, linkSlug } = await scheduled(stores, { inviteCode: CODE });
    await (await hostOf(first, roomId)).ask("webinar:updateConfig", { inviteCode: LIVE });
    await drain(first);
    const host = await hostOf(second, roomId);
    expect(await answers(second, linkSlug, "Eve", [CODE, LIVE])).toMatchObject([WRONG_CODE, WATCHING]);
    await host.ask("webinar:updateConfig", { inviteCode: null });
    await drain(second);

    const third = await startSfu(stores);
    await hostOf(third, roomId);
    expect(await answers(third, linkSlug, "Max", [undefined])).toMatchObject([WATCHING]);
  });

  it("comes back with an unscheduled webinar, whose old link lets nobody in", async () => {
    const { stores, first, second } = await twoSfus();
    const before = await hostOf(first, ROOM);
    await before.ask("webinar:updateConfig", { enabled: true, inviteCode: LIVE });
    const { slug: old } = await before.ask("webinar:generateLink");
    await drain(first);

    const host = await hostOf(second, ROOM);
    expect(await answers(second, old, "Eve", [undefined, LIVE])).toEqual(Array(2).fill({ error: "Webinar is not live." }));
    await host.ask("webinar:updateConfig", { enabled: true });
    const { slug } = await host.ask("webinar:generateLink");
    expect(await answers(second, slug, "Eve", [undefined, LIVE])).toMatchObject([NEEDS_CODE, WATCHING]);
    expect(JSON.stringify(await stores.recovery.read(`conclave:${ROOM}`))).not.toContain(LIVE);

    await host.ask("admin:endRoom", { message: "Done", delayMs: 0 });
    await vi.waitFor(() => expect(second.state.rooms.size).toBe(0));
    const next = await hostOf(first, ROOM);
    expect(await next.ask("webinar:updateConfig", { enabled: true })).toMatchObject({ config: { requiresInviteCode: false } });
  });
});

describe("a lost call nobody from it came back to", () => {
  it("leaves no code behind for the people who meet there next", async () => {
    const { first, second } = await twoSfus();
    const before = await hostOf(first, ROOM);
    await before.ask("webinar:updateConfig", { enabled: true, inviteCode: LIVE });
    await drain(first);
    const { who, sessionId } = account("Max");
    const max = await sit(second, who, { roomId: ROOM, sessionId, claims: { allowRoomCreation: true } });
    expect(await max.join()).toMatchObject({ status: "waiting" });

    second.state.rooms.get(`conclave:${ROOM}`)!.endLostCall();

    const next = await hostOf(second, ROOM);
    expect(await next.ask("webinar:updateConfig", { enabled: true })).toMatchObject({ config: { requiresInviteCode: false } });
  });
});

describe("a webinar whose code cannot be read", () => {
  it("lets nobody in until the host sets a new one", async () => {
    const stores = durable();
    const sfu = await startSfu(stores);
    const { id, roomId, linkSlug } = await scheduled(stores, { inviteCode: CODE });
    await stores.schedule.commit((tx) => {
      const { value } = tx.get("webinar", id)!;
      tx.put("webinar", { ...value, inviteCodeHash: null });
      return done(undefined);
    });
    const host = await hostOf(sfu, roomId);

    expect(await answers(sfu, linkSlug, "Eve", [undefined, CODE])).toEqual([NEEDS_CODE, WRONG_CODE]);
    await host.ask("webinar:updateConfig", { inviteCode: LIVE });
    expect(await answers(sfu, linkSlug, "Eve", [LIVE])).toMatchObject([WATCHING]);
  });

  it("keeps an unscheduled webinar's old code and says so when a new one cannot be saved", async () => {
    const stores = durable();
    let isDown = false;
    const recovery: Durable["recovery"] = {
      ...stores.recovery,
      write: (...record) => (isDown ? Promise.reject(new Error("the disk is full")) : stores.recovery.write(...record)),
    };
    const sfu = await startSfu({ ...stores, recovery });
    const host = await hostOf(sfu, ROOM);
    await host.ask("webinar:updateConfig", { enabled: true, inviteCode: CODE });
    const { slug } = await host.ask("webinar:generateLink");
    isDown = true;

    for (const inviteCode of [LIVE, null]) {
      expect(await host.tell("webinar:updateConfig", { inviteCode })).toEqual({ error: "Couldn't save, try again." });
    }

    expect(await answers(sfu, slug, "Eve", [undefined, LIVE, CODE])).toMatchObject([NEEDS_CODE, WRONG_CODE, WATCHING]);
  });

  it("keeps the old code and says so when a new one cannot be saved", async () => {
    const stores = durable();
    let isDown = false;
    const unlessDown = <T>(run: () => Promise<T>) => (isDown ? Promise.reject(new Error("redis://secret-host is down")) : run());
    const schedule: ControlPlaneStore = {
      ...stores.schedule,
      commit: (command) => unlessDown(() => stores.schedule.commit(command)),
      read: (query) => unlessDown(() => stores.schedule.read(query)),
    };
    const sfu = await startSfu({ ...stores, schedule });
    const { id, roomId, linkSlug } = await scheduled(stores, { inviteCode: CODE });
    const host = await hostOf(sfu, roomId);
    isDown = true;
    expect(await host.tell("webinar:updateConfig", { inviteCode: LIVE })).toEqual({ error: "Couldn't save, try again." });
    expect((await watch(sfu, linkSlug, "Eve", LIVE)).answer.status).toBeUndefined();
    isDown = false;

    expect(await answers(sfu, linkSlug, "Eve", [LIVE, CODE])).toMatchObject([WRONG_CODE, WATCHING]);
    expect(await stores.schedule.read(webinarById(id))).toMatchObject({ requiresInviteCode: true });
  });
});

describe("while the code of an unscheduled webinar is being saved", () => {
  it("asks for the old one until the save is through", async () => {
    const { sfu, host, hold } = await slowToSave();
    await host.ask("webinar:updateConfig", { inviteCode: CODE });
    const { slug } = await host.ask("webinar:generateLink");
    const save = hold();
    const answer = host.tell("webinar:updateConfig", { inviteCode: null });
    await save.waiting;

    expect(await answers(sfu, slug, "Eve", [undefined])).toEqual([NEEDS_CODE]);
    save.fail(new Error("the disk is full"));
    expect(await answer).toEqual({ error: "Couldn't save, try again." });
    expect(await answers(sfu, slug, "Eve", [undefined])).toEqual([NEEDS_CODE]);
  });

  it("is not lost to another change to the call made in between", async () => {
    const { stores, sfu, host, hold } = await slowToSave();
    const save = hold();
    const answer = host.ask("webinar:updateConfig", { inviteCode: LIVE });
    await save.waiting;
    sfu.state.rooms.get(`conclave:${ROOM}`)!.grantHost("max@example.test", "promoted");
    save.open();
    await answer;

    const second = await startSfu(stores);
    const next = await hostOf(second, ROOM);
    expect(await next.ask("webinar:getConfig")).toMatchObject({ requiresInviteCode: true });
  });
});

describe("a code of an unscheduled webinar that is still being saved when the call changes under it", () => {
  const UNSAVED = { error: "Couldn't save, try again." };

  it("moves to the next SFU together with the hosts", async () => {
    const { stores, sfu, host, hold } = await slowToSave();
    const save = hold();
    host.socket.emit("webinar:updateConfig", { inviteCode: LIVE }, () => {});
    await save.waiting;
    const drained = drain(sfu);
    await vi.waitFor(() => expect(sfu.state.rooms.size).toBe(0));
    save.open();
    await drained;
    await vi.waitFor(() => expect(sfu.state.roomCommitsInFlight.size).toBe(0));

    const second = await startSfu(stores);
    const { lost } = await second.state.roomRecovery.recall(`conclave:${ROOM}`);
    expect([lost?.hostUserKey, lost?.webinarInviteCodeHash].map((kept) => typeof kept)).toEqual(["string", "string"]);
  });

  it("does not bring back a call everybody left meanwhile", async () => {
    const { stores, sfu, host, hold } = await slowToSave();
    const save = hold();
    host.socket.emit("webinar:updateConfig", { inviteCode: LIVE }, () => {});
    await save.waiting;
    const room = sfu.state.rooms.get(`conclave:${ROOM}`)!;
    host.leave();
    await vi.waitFor(() => expect(room.isEmpty()).toBe(true));
    cleanupRoom(sfu.state, room);
    save.open();
    await vi.waitFor(() => expect(sfu.state.roomCommitsInFlight.size).toBe(0));

    expect(await stores.recovery.read(`conclave:${ROOM}`)).toMatchObject({ liveAt: null, webinarInviteCodeHash: null });
  });

  it("is not called saved when another change wrote the old one over it", async () => {
    const { stores, sfu, host, hold } = await slowToSave();
    const save = hold();
    const answer = host.tell("webinar:updateConfig", { inviteCode: LIVE });
    await save.waiting;
    sfu.state.rooms.get(`conclave:${ROOM}`)!.grantHost("max@example.test", "promoted");
    save.open();
    const again = hold();
    await again.waiting;
    again.fail(new Error("the disk is full"));

    expect(await answer).toEqual(UNSAVED);
    expect(await host.ask("webinar:getConfig")).toMatchObject({ requiresInviteCode: false });
    await vi.waitFor(async () =>
      expect(await stores.recovery.read(`conclave:${ROOM}`)).toMatchObject({ webinarInviteCodeHash: null }));
  });

  it("gives way to the change asked for after it", async () => {
    const { stores, host, hold } = await slowToSave();
    const save = hold();
    const both = [LIVE, null].map((inviteCode) => host.ask("webinar:updateConfig", { inviteCode }));
    await save.waiting;
    save.open();

    expect(await Promise.all(both)).toMatchObject([{ success: true }, { config: { requiresInviteCode: false } }]);
    expect(await stores.recovery.read(`conclave:${ROOM}`)).toMatchObject({ webinarInviteCodeHash: null });
  });

  it("is refused while the SFU cannot confirm it has the room, and lets go of the new link", async () => {
    const { sfu, host } = await slowToSave();
    const { who, sessionId } = account("Max");
    const other = await sit(sfu, who, { roomId: "def-mnop-xyz", sessionId, opens: true });
    await other.join();
    const holds = vi.spyOn(sfu.state.roomRegistry, "holdsLease").mockReturnValue(false);
    const renews = vi.spyOn(sfu.state.roomRegistry, "renewRoom").mockRejectedValue(new RoomLeaseExpiredError(ROOM));

    expect(await host.tell("webinar:updateConfig", { inviteCode: LIVE, linkSlug: "keynote" })).toEqual(UNSAVED);

    holds.mockRestore();
    renews.mockRestore();
    expect(await other.ask("webinar:updateConfig", { linkSlug: "keynote" })).toMatchObject({ config: { linkSlug: "keynote" } });
  });
});

describe("a link asked for together with a new code", () => {
  const slowSchedule = async () => {
    const stores = durable();
    const { through, hold } = holdable();
    const schedule: ControlPlaneStore = {
      ...stores.schedule,
      commit: (command) => through(() => stores.schedule.commit(command)),
    };
    const sfu = await startSfu({ ...stores, schedule });
    const { roomId } = await scheduled(stores);
    const host = await hostOf(sfu, roomId);
    const { who, sessionId } = account("Max");
    const other = await sit(sfu, who, { roomId: "def-mnop-xyz", sessionId, opens: true });
    await other.join();
    return { sfu, host, other, save: hold() };
  };
  const TAKEN = { error: "This webinar link code is already in use." };

  it("belongs to the webinar while the code is being saved, but lets nobody in before", async () => {
    const { sfu, host, other, save } = await slowSchedule();
    const answer = host.tell("webinar:updateConfig", { inviteCode: LIVE, linkSlug: "keynote" });
    await save.waiting;

    expect(await other.tell("webinar:updateConfig", { linkSlug: "keynote" })).toEqual(TAKEN);
    expect((await watch(sfu, "keynote", "Eve")).answer.status).toBeUndefined();
    save.open();
    expect(await answer).toMatchObject({ config: { requiresInviteCode: true, linkSlug: "keynote" } });
    expect(await answers(sfu, "keynote", "Eve", [undefined, LIVE])).toMatchObject([NEEDS_CODE, WATCHING]);
  });

  it("is free again when the code could not be saved", async () => {
    const { host, other, save } = await slowSchedule();
    const answer = host.tell("webinar:updateConfig", { inviteCode: LIVE, linkSlug: "keynote" });
    await save.waiting;
    save.fail(new Error("the store is down"));

    expect(await answer).toEqual({ error: "Couldn't save, try again." });
    expect(await other.ask("webinar:updateConfig", { linkSlug: "keynote" })).toMatchObject({ config: { linkSlug: "keynote" } });
  });
});

describe("a settings change that is refused", () => {
  it.each([
    { reason: "the attendee cap is not valid", refused: { maxAttendees: 0 } },
    { reason: "the link is too short", refused: { linkSlug: "a" } },
    { reason: "the link belongs to another webinar", refused: { linkSlug: "keynote" } },
  ])("leaves the code as it was when $reason", async ({ refused }) => {
    const { stores, first } = await twoSfus();
    await scheduled(stores, { linkSlug: "keynote" });
    const { roomId, linkSlug } = await scheduled(stores, { inviteCode: CODE });
    const host = await hostOf(first, roomId);

    expect((await host.tell("webinar:updateConfig", { inviteCode: null, qaEnabled: false, ...refused })).error).toBeTruthy();

    expect(await host.ask("webinar:getConfig")).toMatchObject({ requiresInviteCode: true, qaEnabled: true });
    expect(await answers(first, linkSlug, "Eve", [undefined])).toEqual([NEEDS_CODE]);
  });
});

describe("a code changed in the schedule on another SFU", () => {
  it("is the one the next viewer needs, also on a link the host replaced", async () => {
    const { stores, first } = await twoSfus();
    const { id, roomId, linkSlug } = await scheduled(stores);
    const host = await hostOf(first, roomId);
    expect(await answers(first, linkSlug, "Ben", [undefined])).toMatchObject([WATCHING]);

    await editSchedule(stores, id, { inviteCode: CODE });
    expect(await answers(first, linkSlug, "Eve", [undefined, CODE])).toMatchObject([NEEDS_CODE, WATCHING]);
    await host.heard("webinar:configChanged", ({ requiresInviteCode }) => requiresInviteCode === true);

    const { slug } = await host.ask("webinar:rotateLink");
    await editSchedule(stores, id, { inviteCode: "newer-code" });
    expect(await answers(first, slug, "Max", [CODE, "newer-code"])).toMatchObject([WRONG_CODE, WATCHING]);
  });

  it("does not come back over a newer one the host saved during the webinar", async () => {
    const { stores, first } = await twoSfus();
    const { id, roomId, linkSlug } = await scheduled(stores);
    const host = await hostOf(first, roomId);
    await editSchedule(stores, id, { inviteCode: CODE });
    await host.ask("webinar:updateConfig", { inviteCode: LIVE });
    expect(await answers(first, linkSlug, "Eve", [CODE, LIVE])).toMatchObject([WRONG_CODE, WATCHING]);

    await editSchedule(stores, id, { title: "Another title" });
    expect(await answers(first, linkSlug, "Max", [CODE, LIVE])).toMatchObject([WRONG_CODE, WATCHING]);
    await editSchedule(stores, id, { inviteCode: CODE });
    expect(await answers(first, linkSlug, "Kim", [LIVE, CODE])).toMatchObject([WRONG_CODE, WATCHING]);
  });
});

describe("Stop new attendees", () => {
  it("lets back in a viewer whose connection dropped and a speaker moved to the audience, and nobody new", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const ben = await watch(sfu, slug, "Ben");
    const speaker = await speak(sfu, host, account("Lee"));
    await host.ask("webinar:updateConfig", { locked: true });
    await loseConnection(sfu, ben.seat);
    await moveToAudience(host, speaker);

    const back = [await watch(sfu, slug, "Ben"), await watch(sfu, slug, "Lee"), await watch(sfu, slug, "Eve")];

    expect(back.map(({ answer }) => answer)).toMatchObject([WATCHING, WATCHING, LOCKED]);
    back[0].seat.leave();
    await vi.waitFor(() => expect(sfu.state.rooms.get(`conclave:${ROOM}`)!.getWebinarAttendeeCount()).toBe(1));
    expect((await watch(sfu, slug, "Ben")).answer).toEqual(LOCKED);
  });

  it("keeps everybody out once the webinar has ended, also on a link the host replaced", async () => {
    const { stores, first } = await twoSfus();
    const { id, roomId } = await scheduled(stores);
    const host = await hostOf(first, roomId);
    const { slug } = await host.ask("webinar:rotateLink");
    const ben = await watch(first, slug, "Ben");
    expect(ben.answer).toMatchObject(WATCHING);
    await loseConnection(first, ben.seat, roomId);
    await editSchedule(stores, id, { status: "ended" });

    expect((await watch(first, slug, "Ben")).answer).toEqual(LOCKED);
  });
});
