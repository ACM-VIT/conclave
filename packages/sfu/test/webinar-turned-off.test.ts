import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import type { ControlPlaneStore } from "../server/controlPlane/store.js";
import { deleteWebinar, updateWebinar, webinarById } from "../server/controlPlane/webinarCommands.js";
import { advanceScheduledWebinars, notifyRoomConfig } from "../server/scheduledWebinarScheduler.js";
import { closeRecordedCalls, durable, sit, startSfu, type Durable, type Seat, type Sfu } from "./support/recordedCall.js";
import {
  account,
  CODE,
  drain,
  holdable,
  hostOf,
  loseConnection,
  NEEDS_CODE,
  ROOM,
  scheduled,
  speak,
  watch,
  WATCHING,
  webinar,
} from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

afterEach(closeRecordedCalls);

const NOT_LIVE = { error: "Webinar is not live." };
const ENDED = "This meeting has been ended by the host.";
const TOLD_ENDED = { ...NOT_LIVE, roomEnded: { message: ENDED } };
const UNSAVED = { error: "Couldn't save, try again." };
const operator = { email: null, isAdmin: true };
const turn = (host: Seat, enabled: boolean) => host.ask("webinar:updateConfig", { enabled });
const seated = (sfu: Sfu, roomId = ROOM) =>
  [...sfu.state.rooms.get(`conclave:${roomId}`)!.clients.values()].map(({ isWebinarAttendee }) =>
    isWebinarAttendee ? "audience" : "stage");

const isPutOut = async ({ seat }: Awaited<ReturnType<typeof watch>>) => {
  expect(await seat.heard("roomEnded")).toMatchObject({ message: ENDED });
  await vi.waitFor(() => expect(seat.socket.connected).toBe(false));
};

describe("turning webinar mode off", () => {
  it("puts every viewer out before the host is told it is off, and leaves the stage alone", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const lee = await speak(sfu, host, account("Lee"));
    const ben = await watch(sfu, slug, "Ben");
    const kim = await watch(sfu, slug, "Kim");
    await loseConnection(sfu, kim.seat);
    expect(seated(sfu).filter((place) => place === "audience")).toHaveLength(2);

    expect(await turn(host, false)).toMatchObject({ config: { enabled: false, attendeeCount: 0 } });

    expect(seated(sfu)).toEqual(["stage", "stage"]);
    await isPutOut(ben);
    expect((await watch(sfu, slug, "Kim")).answer).toMatchObject(TOLD_ENDED);
    expect((await watch(sfu, slug, "Eve")).answer).toEqual(NOT_LIVE);
    expect(await lee.seat.ask("sendChat", { content: "Still here" })).toMatchObject({ success: true });
  });

  it("keeps a scheduled webinar off on the next SFU until the host turns it on there", async () => {
    const stores = durable();
    const [first, second] = [await startSfu(stores), await startSfu(stores)];
    const { roomId, linkSlug } = await scheduled(stores);
    const before = await hostOf(first, roomId);
    const ben = await watch(first, linkSlug, "Ben");
    expect(ben.answer).toMatchObject(WATCHING);
    await turn(before, false);
    await isPutOut(ben);
    await drain(first);

    expect((await watch(second, linkSlug, "Ben")).answer).toEqual(NOT_LIVE);
    const host = await hostOf(second, roomId);
    expect(await host.ask("webinar:getConfig")).toMatchObject({ enabled: false });
    expect((await watch(second, linkSlug, "Ben")).answer).toEqual(NOT_LIVE);

    expect(await turn(host, true)).toMatchObject({ config: { enabled: true } });
    expect((await watch(second, linkSlug, "Ben")).answer).toMatchObject(WATCHING);
  });

  it("lets a speaker of a scheduled webinar back in after their connection dropped", async () => {
    const stores = durable();
    const sfu = await startSfu(stores);
    const { roomId, linkSlug } = await scheduled(stores);
    const host = await hostOf(sfu, roomId);
    const audience = await watch(sfu, linkSlug, "Ben");
    const [viewer] = [...sfu.state.rooms.get(`conclave:${roomId}`)!.clients.values()].filter((client) => client.isWebinarAttendee);
    await host.ask("webinar:promoteAttendee", { userId: viewer.id });
    await audience.seat.heard("webinar:promoted");
    audience.seat.leave();
    const { who, sessionId } = account("Ben");
    const onStage = await sit(sfu, who, { roomId, sessionId });
    await onStage.join();
    await turn(host, false);
    await loseConnection(sfu, onStage, roomId);

    expect(await (await sit(sfu, who, { roomId, sessionId })).join()).toMatchObject({ status: "joined" });
  });
});

const withSchedule = (stores: Durable, commit: ControlPlaneStore["commit"]): Durable => ({
  ...stores,
  schedule: { ...stores.schedule, commit },
});

describe("two hosts who change the webinar at once", () => {
  it("leave it off when Off was pressed last, also when the earlier change is saved after it", async () => {
    const stores = durable();
    const { through, hold } = holdable();
    const sfu = await startSfu({
      ...stores,
      recovery: { ...stores.recovery, write: (...record) => through(() => stores.recovery.write(...record)) },
    });
    const ada = await hostOf(sfu, ROOM);
    const { seat: max, userId } = await speak(sfu, ada, account("Max"));
    await ada.ask("promoteHost", { userId });
    await turn(ada, true);
    const { slug } = await ada.ask("webinar:generateLink");
    const ben = await watch(sfu, slug, "Ben");
    const save = hold();
    const changes = [ada.ask("webinar:updateConfig", { enabled: true, inviteCode: CODE })];
    await save.waiting;

    changes.push(turn(max, false));
    await isPutOut(ben);
    save.open();
    await Promise.all(changes);

    expect(await ada.ask("webinar:getConfig")).toMatchObject({ enabled: false, requiresInviteCode: true });
    expect((await watch(sfu, slug, "Eve", CODE)).answer).toEqual(NOT_LIVE);
  });

  it("keep the access code when the one who pressed Off is removed before their turn", async () => {
    const stores = durable();
    const { through, hold } = holdable();
    const sfu = await startSfu({
      ...stores,
      recovery: { ...stores.recovery, write: (...record) => through(() => stores.recovery.write(...record)) },
    });
    const ada = await hostOf(sfu, ROOM);
    const { seat: max, userId } = await speak(sfu, ada, account("Max"));
    await ada.ask("promoteHost", { userId });
    const save = hold();
    const saving = ada.ask("webinar:updateConfig", { enabled: true, inviteCode: CODE });
    await save.waiting;

    max.socket.emit("webinar:updateConfig", { enabled: false, inviteCode: null }, () => {});
    await max.ask("webinar:getConfig");
    const removing = ada.ask("kickUser", { userId });
    await vi.waitFor(() => expect(max.socket.connected).toBe(false));
    save.open();
    await Promise.all([saving, removing]);

    await vi.waitFor(async () =>
      expect(await ada.ask("webinar:getConfig")).toMatchObject({ enabled: false, requiresInviteCode: true }));
  });

  it("do not tell the new link to one who pressed Off and is no longer a host", async () => {
    const stores = durable();
    const { through, hold } = holdable();
    const sfu = await startSfu({
      ...stores,
      recovery: { ...stores.recovery, write: (...record) => through(() => stores.recovery.write(...record)) },
    });
    const ada = await hostOf(sfu, ROOM);
    const { seat: max, userId } = await speak(sfu, ada, account("Max"));
    await ada.ask("promoteHost", { userId });
    const save = hold();
    const saving = ada.ask("webinar:updateConfig", { enabled: true, inviteCode: CODE });
    await save.waiting;

    const turnedOff = new Promise((resolve) => {
      max.socket.emit("webinar:updateConfig", { enabled: false }, resolve);
    });
    await max.ask("webinar:getConfig");
    const demoting = ada.ask("demoteHost", { userId });
    await vi.waitFor(() => expect(max.ask("webinar:getConfig")).rejects.toThrow("Only admins"));
    save.open();
    await Promise.all([saving, demoting]);

    expect(await turnedOff).toEqual({ error: "Only admins can manage webinar settings" });
    expect(await ada.ask("webinar:getConfig")).toMatchObject({ enabled: false });
  });

  it("keep an ordinary call closed when the one who pressed On stops being a host before it is saved", async () => {
    const stores = durable();
    const { through, hold } = holdable();
    const sfu = await startSfu({
      ...stores,
      recovery: { ...stores.recovery, write: (...record) => through(() => stores.recovery.write(...record)) },
    });
    const ada = await hostOf(sfu, ROOM);
    const { seat: max, userId } = await speak(sfu, ada, account("Max"));
    await ada.ask("promoteHost", { userId });
    const save = hold();
    const turnedOn = max.tell("webinar:updateConfig", { enabled: true, inviteCode: CODE, linkSlug: "open-doors" });
    await save.waiting;
    const demoting = ada.ask("demoteHost", { userId });
    await vi.waitFor(() => expect(max.ask("webinar:getConfig")).rejects.toThrow("Only admins"));
    save.open();
    await demoting;

    expect(await turnedOn).toEqual({ error: "Only admins can manage webinar settings" });
    const settings = await ada.ask("webinar:getConfig");
    expect(settings).toMatchObject({ enabled: false });
    expect(JSON.stringify(settings)).not.toContain("open-doors");
  });

  it.each([
    ["it is saved", false],
    ["the store loses the answer to a save it made", true],
  ])("keep a scheduled webinar closed when the one who pressed On stops being a host before %s", async (_, isAnswerLost) => {
    const stores = durable();
    const { through, hold } = holdable();
    let losesAnswer = false;
    const sfu = await startSfu(withSchedule(stores, (command) => through(async () => {
      const saved = await stores.schedule.commit(command);
      if (!losesAnswer) return saved;
      losesAnswer = false;
      throw new Error("the answer was lost");
    })));
    const { id, roomId, linkSlug } = await scheduled(stores, { coHosts: [{ email: "max@example.test" }] });
    const ada = await hostOf(sfu, roomId);
    await turn(ada, false);
    const { who, sessionId } = account("Max");
    const max = await sit(sfu, who, { roomId, sessionId });
    await max.join();
    const { userId } = (await max.ask("sendChat", { content: "Hello" })).message;
    const save = hold(1);
    const turnedOn = max.tell("webinar:updateConfig", { enabled: true });
    await save.waiting;
    const demoting = ada.ask("demoteHost", { userId });
    await vi.waitFor(() => expect(max.ask("webinar:getConfig")).rejects.toThrow("Only admins"));
    losesAnswer = isAnswerLost;
    save.open();
    await demoting;

    expect(await turnedOn).toEqual({ error: "Only admins can manage webinar settings" });
    expect(await ada.ask("webinar:getConfig")).toMatchObject({ enabled: false });
    expect((await watch(sfu, linkSlug, "Ben")).answer).toMatchObject(NOT_LIVE);
    expect(await stores.schedule.read(webinarById(id))).toMatchObject({ isTurnedOff: true });
    await turn(ada, true);
    expect((await watch(sfu, linkSlug, "Ben")).answer).toMatchObject(WATCHING);
  });

  it("leave it on when On was pressed last, here and on the next SFU", async () => {
    const stores = durable();
    const { through, hold } = holdable();
    const sfu = await startSfu(withSchedule(stores, (command) => through(() => stores.schedule.commit(command))));
    const { id, roomId, linkSlug } = await scheduled(stores, { coHosts: [{ email: "max@example.test" }] });
    const ada = await hostOf(sfu, roomId);
    const { who, sessionId } = account("Max");
    const max = await sit(sfu, who, { roomId, sessionId });
    await max.join();
    const ben = await watch(sfu, linkSlug, "Ben");
    const save = hold(1);
    const changes = [turn(ada, false)];
    await save.waiting;
    await isPutOut(ben);

    changes.push(turn(max, true));
    await max.ask("webinar:getConfig");
    expect((await watch(sfu, linkSlug, "Ben")).answer).toMatchObject(TOLD_ENDED);
    save.open();
    await Promise.all(changes);

    expect((await watch(sfu, linkSlug, "Ben")).answer).toMatchObject(WATCHING);
    expect(await stores.schedule.read(webinarById(id))).not.toHaveProperty("isTurnedOff");
  });
});

describe("turning a scheduled webinar on together with a code", () => {
  const turnedOff = async (commit: (save: () => ReturnType<ControlPlaneStore["commit"]>) => Promise<unknown>) => {
    const stores = durable();
    let isReady = false;
    const sfu = await startSfu(withSchedule(stores, ((command) => {
      const save = () => stores.schedule.commit(command);
      return isReady ? commit(save) : save();
    }) as ControlPlaneStore["commit"]));
    const webinar = await scheduled(stores);
    const host = await hostOf(sfu, webinar.roomId);
    await turn(host, false);
    isReady = true;
    return { sfu, host, ...webinar };
  };

  it("lets nobody in before both are saved", async () => {
    const meanwhile: unknown[] = [];
    const { sfu, host, linkSlug } = await turnedOff(async (save) => {
      meanwhile.push((await watch(sfu, linkSlug, `Eve-${meanwhile.length}`)).answer);
      return save();
    });

    await host.ask("webinar:updateConfig", { enabled: true, inviteCode: CODE });

    expect(meanwhile).toEqual(meanwhile.map(() => NOT_LIVE));
    expect((await watch(sfu, linkSlug, "Ben")).answer).toEqual(NEEDS_CODE);
    expect((await watch(sfu, linkSlug, "Ben", CODE)).answer).toMatchObject(WATCHING);
  });

  it.each([1, 2])("does all of it or nothing when save number %i fails", async (failing) => {
    let saves = 0;
    const { sfu, host, linkSlug } = await turnedOff((save) =>
      (saves += 1) === failing ? Promise.reject(new Error("the store is down")) : save());

    const { error } = await host.tell("webinar:updateConfig", { enabled: true, inviteCode: CODE });

    expect(await host.ask("webinar:getConfig")).toMatchObject({ enabled: !error, requiresInviteCode: !error });
    expect((await watch(sfu, linkSlug, "Eve")).answer).toEqual(error ? NOT_LIVE : NEEDS_CODE);
  });
});

describe("a viewer who was put out, once the webinar is on again", () => {
  it("is not told that the next one ended when they had left it themselves", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    await watch(sfu, slug, "Ben");
    await turn(host, false);
    await turn(host, true);
    const again = await watch(sfu, slug, "Ben");
    expect(again.answer).toMatchObject(WATCHING);
    again.seat.leave();
    await vi.waitFor(() => expect(seated(sfu)).toEqual(["stage"]));

    await turn(host, false);

    expect((await watch(sfu, slug, "Ben")).answer).toEqual(NOT_LIVE);
  });

  it("gets back in after an Off that could not be saved", async () => {
    const stores = durable();
    let isDown = false;
    const sfu = await startSfu(withSchedule(stores, (command) =>
      isDown ? Promise.reject(new Error("the store is down")) : stores.schedule.commit(command)));
    const { roomId, linkSlug } = await scheduled(stores);
    const host = await hostOf(sfu, roomId);
    const ben = await watch(sfu, linkSlug, "Ben");
    isDown = true;
    expect(await host.tell("webinar:updateConfig", { enabled: false })).toEqual(UNSAVED);
    await isPutOut(ben);
    isDown = false;
    await host.ask("webinar:updateConfig", { inviteCode: CODE });
    expect((await watch(sfu, linkSlug, "Ben")).answer).toMatchObject(TOLD_ENDED);

    await turn(host, true);

    expect((await watch(sfu, linkSlug, "Ben", CODE)).answer).toMatchObject(WATCHING);
  });
});

describe("a scheduled webinar that is over", () => {
  const running = async () => {
    const stores = durable();
    const sfu = await startSfu(stores);
    const webinar = await scheduled(stores);
    const host = await hostOf(sfu, webinar.roomId);
    const [ben, kim] = [await watch(sfu, webinar.linkSlug, "Ben"), await watch(sfu, webinar.linkSlug, "Kim")];
    await loseConnection(sfu, kim.seat, webinar.roomId);
    const operate = async (method: string, path = "") => {
      const answer = await fetch(`${sfu.url}/scheduled-webinars/${webinar.id}${path}`, {
        method,
        headers: { "x-sfu-secret": config.sfuSecret, "x-sfu-client": "conclave", "x-user-email": "ada.quill@example.test" },
      });
      expect(answer.status).toBe(200);
    };
    const tick = () => advanceScheduledWebinars(sfu.state, Date.now(), notifyRoomConfig(sfu.state, () => sfu.io));
    return { stores, sfu, host, ben, operate, tick, ...webinar };
  };

  it.each([
    ["the host ends it", ({ operate }) => operate("POST", "/end")],
    ["the host cancels it", ({ operate }) => operate("POST", "/cancel")],
    ["the host deletes it", ({ operate }) => operate("DELETE")],
    ["it is cancelled on another SFU", async ({ stores, id, tick }) => {
      await stores.schedule.commit(updateWebinar(id, { status: "cancelled" }, operator));
      await tick();
    }],
    ["it ran far past its end", async ({ scheduledEndAt, tick }) => {
      await tick();
      vi.useFakeTimers({ toFake: ["Date"], now: scheduledEndAt + 31 * 60_000 });
      await tick().finally(() => vi.useRealTimers());
    }],
  ] satisfies Array<[string, (call: Awaited<ReturnType<typeof running>>) => Promise<unknown>]>)(
    "has no audience left when %s, and tells whoever was reconnecting",
    async (_how, end) => {
      const call = await running();

      await end(call);

      expect(seated(call.sfu, call.roomId)).toEqual(["stage"]);
      await isPutOut(call.ben);
      expect((await watch(call.sfu, call.linkSlug, "Kim")).answer).toMatchObject(TOLD_ENDED);
      expect((await watch(call.sfu, call.linkSlug, "Eve")).answer).toEqual(NOT_LIVE);
    },
  );

  it.each([
    ["ended", (id: string) => updateWebinar(id, { status: "ended" }, operator)],
    ["deleted", (id: string) => deleteWebinar(id, operator)],
  ])("tells a reconnecting viewer so at once when it was %s on another SFU", async (_how, change) => {
    const { stores, sfu, ben, id, linkSlug } = await running();
    await stores.schedule.commit<unknown>(change(id));

    expect((await watch(sfu, linkSlug, "Kim")).answer).toMatchObject(TOLD_ENDED);
    await isPutOut(ben);
  });

  it("cannot be turned on again", async () => {
    const { host, operate } = await running();
    await operate("POST", "/end");

    expect(await host.tell("webinar:updateConfig", { enabled: true })).toEqual({
      error: "This webinar has already concluded.",
    });
    expect(await host.ask("webinar:getConfig")).toMatchObject({ enabled: false });
  });
});

describe("the link the host makes in place of the old one", () => {
  it("reaches the hosts and nobody else", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const lee = await speak(sfu, host, account("Lee"));
    const ben = await watch(sfu, slug, "Ben");

    const replaced = await host.ask("webinar:rotateLink");

    expect(await host.heard("webinar:configChanged")).toMatchObject({ linkSlug: replaced.slug });
    for (const { seat } of [lee, ben]) {
      expect(await seat.heard("webinar:configChanged")).toMatchObject({ enabled: true, linkSlug: null, link: null });
      expect(seat.person.received.map(({ text }) => text).join()).not.toContain(replaced.slug);
    }
  });
});

describe("the link of a webinar that is turned off and on again", () => {
  it("lets in the people who already have it, until the host replaces it", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    await turn(host, false);
    expect((await watch(sfu, slug, "Ben")).answer).toEqual(NOT_LIVE);

    await turn(host, true);

    expect(await host.ask("webinar:generateLink")).toMatchObject({ slug });
    expect((await watch(sfu, slug, "Ben")).answer).toMatchObject(WATCHING);
    const replaced = await host.ask("webinar:rotateLink");
    expect((await watch(sfu, slug, "Eve")).answer).toEqual(NOT_LIVE);
    expect((await watch(sfu, replaced.slug, "Eve")).answer).toMatchObject(WATCHING);
  });
});
