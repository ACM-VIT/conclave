import { afterEach, describe, expect, it, vi } from "vitest";
import { updateWebinar } from "../server/controlPlane/webinarCommands.js";
import { advanceScheduledWebinars, notifyRoomConfig } from "../server/scheduledWebinarScheduler.js";
import { closeRecordedCalls, durable, sit, startSfu, type Seat, type Sfu } from "./support/recordedCall.js";
import {
  account,
  drain,
  hostOf,
  loseConnection,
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
    expect((await watch(sfu, slug, "Kim")).answer).toMatchObject({ ...NOT_LIVE, roomEnded: { message: ENDED } });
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

  it("is what cancelling the schedule does to the people watching", async () => {
    const stores = durable();
    const sfu = await startSfu(stores);
    const { id, roomId, linkSlug } = await scheduled(stores);
    await hostOf(sfu, roomId);
    const ben = await watch(sfu, linkSlug, "Ben");
    await stores.schedule.commit(updateWebinar(id, { status: "cancelled" }, { email: null, isAdmin: true }));

    await advanceScheduledWebinars(sfu.state, Date.now(), notifyRoomConfig(sfu.state, () => sfu.io));

    expect(seated(sfu, roomId)).toEqual(["stage"]);
    await isPutOut(ben);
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
