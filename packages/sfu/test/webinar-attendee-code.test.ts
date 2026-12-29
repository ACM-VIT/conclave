import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_BROWSER_GUEST_PASSES } from "@conclave/meeting-core/guest-join-claims";
import { createWebinar, updateWebinar } from "../server/controlPlane/webinarCommands.js";
import { advanceScheduledWebinars } from "../server/scheduledWebinarScheduler.js";
import { forceDrainRooms } from "../server/serverShutdown.js";
import {
  closeRecordedCalls,
  durable,
  letIn,
  person,
  sit,
  startSfu,
  type Durable,
  type Person,
  type Seat,
  type Sfu,
} from "./support/recordedCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

const ROOM = "abc-mnop-xyz";
const CODE = "tea-time";
const NEEDS_CODE = { error: "Webinar invite code required." };
const WRONG_CODE = { error: "Invalid webinar invite code." };
const WATCHING = { status: "joined", webinarRole: "attendee" };

afterEach(closeRecordedCalls);

const webinar = async (config: { publicAccess: boolean; inviteCode?: string }) => {
  const sfu = await startSfu();
  const host = await sit(sfu, person("Ada", "ada.quill@example.test"), { roomId: ROOM, sessionId: "tab-ada", opens: true });
  await host.join();
  await host.ask("webinar:updateConfig", { enabled: true, ...config });
  const { slug } = await host.ask("webinar:generateLink");
  return { sfu, host, slug };
};

type Viewer = { who: Person; sessionId: string; claims?: Record<string, unknown> };

const account = (name: string, sessionId = `tab-${name}`): Viewer => ({
  who: person(name, `${name.toLowerCase()}@example.test`),
  sessionId,
});
const guestNamed = (name: string): Viewer => ({ who: person(name), sessionId: `tab-${name}` });
const guestWithPass = (name: string, guestRoom: string, guestProof = `pass-of-${name}`): Viewer => ({
  ...guestNamed(name),
  claims: { userId: `guest-gp_${name}-${guestRoom}`, guestProof, guestRoom },
});

const watchAs = async (sfu: Sfu, slug: string, viewer: Viewer, webinarInviteCode?: string) => {
  const { who, sessionId, claims } = viewer;
  const seat = await sit(sfu, who, { roomId: slug, sessionId, claims, watches: true });
  const answer = await seat.tell("joinRoom", {
    roomId: slug,
    sessionId,
    ...(webinarInviteCode ? { webinarInviteCode } : {}),
  });
  return { seat, answer };
};

const watch = (sfu: Sfu, slug: string, name: string, webinarInviteCode?: string) =>
  watchAs(sfu, slug, account(name), webinarInviteCode);

const speak = async (sfu: Sfu, host: Seat, speaker: Viewer) => {
  const seat = await sit(sfu, speaker.who, { roomId: ROOM, sessionId: speaker.sessionId, claims: speaker.claims });
  await letIn(host, seat, (userId) => host.ask("admitUser", { userId }));
  const { userId } = (await seat.ask("sendChat", { content: "Hello" })).message;
  return { seat, userId };
};

const moveToAudience = async (host: Seat, speaker: Awaited<ReturnType<typeof speak>>) => {
  await host.ask("webinar:demoteParticipant", { userId: speaker.userId });
  await speaker.seat.heard("webinar:demoted");
};

const loseConnection = async (sfu: Sfu, seat: Seat, roomId = ROOM) => {
  const room = sfu.state.rooms.get(`conclave:${roomId}`)!;
  const pending = room.pendingDisconnects.size;
  seat.socket.io.engine.close();
  await vi.waitFor(() => expect(room.pendingDisconnects.size).toBe(pending + 1));
};

const alsoShowing = (viewer: Viewer, other: Viewer): Viewer => ({
  ...viewer,
  claims: { ...viewer.claims, guestWas: [{ userKey: other.claims?.userId, guestProof: other.claims?.guestProof }] },
});

describe.each([
  { access: "on", publicAccess: true },
  { access: "off", publicAccess: false },
])("the attendee code with Public access $access", ({ publicAccess }) => {
  it("is asked of everyone who opens the link", async () => {
    const { sfu, slug } = await webinar({ publicAccess, inviteCode: CODE });
    expect((await watch(sfu, slug, "Eve")).answer).toEqual(NEEDS_CODE);
    expect((await watch(sfu, slug, "Eve", "coffee-time")).answer).toEqual(WRONG_CODE);
    expect((await watch(sfu, slug, "Eve", CODE)).answer).toMatchObject(WATCHING);
  });

  it("is not asked of a viewer who comes back to their seat after the host set it", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess });
    const ben = await watch(sfu, slug, "Ben");
    expect(ben.answer).toMatchObject(WATCHING);
    await host.ask("webinar:updateConfig", { inviteCode: CODE });
    await loseConnection(sfu, ben.seat);

    const back = await watch(sfu, slug, "Ben");

    expect(back.answer).toMatchObject(WATCHING);
    expect((await watch(sfu, slug, "Eve")).answer).toEqual(NEEDS_CODE);
    back.seat.leave();
    await vi.waitFor(() => expect(sfu.state.rooms.get(`conclave:${ROOM}`)!.getWebinarAttendeeCount()).toBe(0));
    expect((await watch(sfu, slug, "Ben")).answer).toEqual(NEEDS_CODE);
  });

  it("does not put out a viewer who comes back with the code from before the host changed it", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess, inviteCode: CODE });
    const ben = await watch(sfu, slug, "Ben", CODE);
    await host.ask("webinar:updateConfig", { inviteCode: "new-code" });
    await loseConnection(sfu, ben.seat);

    expect((await watch(sfu, slug, "Ben", CODE)).answer).toMatchObject(WATCHING);
    expect((await watch(sfu, slug, "Eve", CODE)).answer).toEqual(WRONG_CODE);
  });

  it("is not asked of a speaker the host moved to the audience until the host removes them", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess, inviteCode: CODE });
    const speaker = await sit(sfu, person("Ben", "ben@example.test"), { roomId: ROOM, sessionId: "tab-Ben" });
    await letIn(host, speaker, (userId) => host.ask("admitUser", { userId }));
    const { userId } = (await speaker.ask("sendChat", { content: "Hello" })).message;
    await host.ask("webinar:demoteParticipant", { userId });
    await speaker.heard("webinar:demoted");

    expect((await watch(sfu, slug, "Ben")).answer).toMatchObject(WATCHING);
    expect((await watch(sfu, slug, "Eve")).answer).toEqual(NEEDS_CODE);

    expect(await host.ask("kickUser", { userId })).toEqual({ success: true });
    expect((await watch(sfu, slug, "Ben")).answer).toEqual(NEEDS_CODE);
    expect((await watch(sfu, slug, "Ben", CODE)).answer).toMatchObject(WATCHING);
  });
});

describe("coming back without the code", () => {
  it("is for a guest who proves the seat is theirs, not for anyone who names it", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const named = await watchAs(sfu, slug, guestNamed("Zoe"));
    const proven = await watchAs(sfu, slug, guestWithPass("Lee", slug));
    expect([named.answer, proven.answer]).toMatchObject([WATCHING, WATCHING]);
    await host.ask("webinar:updateConfig", { inviteCode: CODE });
    await loseConnection(sfu, named.seat);
    await loseConnection(sfu, proven.seat);

    expect((await watchAs(sfu, slug, guestNamed("Zoe"))).answer).toEqual(NEEDS_CODE);
    expect((await watchAs(sfu, slug, guestNamed("Zoe"), CODE)).answer).toMatchObject(WATCHING);
    expect((await watchAs(sfu, slug, guestWithPass("Lee", slug, "another-pass"))).answer.error).toMatch(/could not be verified/);
    expect((await watchAs(sfu, slug, guestWithPass("Lee", slug))).answer).toMatchObject(WATCHING);
  });

  it("works from another tab of the account that was watching", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const ben = await watch(sfu, slug, "Ben");
    await host.ask("webinar:updateConfig", { inviteCode: CODE });
    await loseConnection(sfu, ben.seat);

    expect((await watchAs(sfu, slug, account("Ben", "tab-new"))).answer).toMatchObject(WATCHING);
  });

  it("is for a guest speaker moved to the audience only on their pass", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true, inviteCode: CODE });
    await moveToAudience(host, await speak(sfu, host, guestNamed("Zoe")));
    await moveToAudience(host, await speak(sfu, host, guestWithPass("Lee", ROOM)));

    expect((await watchAs(sfu, slug, guestNamed("Zoe"))).answer).toEqual(NEEDS_CODE);
    expect((await watchAs(sfu, slug, guestWithPass("Max", slug))).answer).toEqual(NEEDS_CODE);
    expect((await watchAs(sfu, slug, guestWithPass("Lee", slug))).answer).toMatchObject(WATCHING);
  });

  it("does not reach a pass the room cannot link to the speaker's, so a removal cannot miss it", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true, inviteCode: CODE });
    const pass = (nth: number) => guestWithPass(`Lee-${nth}`, slug);
    await moveToAudience(host, await speak(sfu, host, guestWithPass("Lee-0", ROOM)));
    for (let nth = 1; nth < MAX_BROWSER_GUEST_PASSES; nth += 1) {
      expect((await watchAs(sfu, slug, alsoShowing(pass(nth), pass(nth - 1)))).answer).toMatchObject(WATCHING);
    }
    const oneTooMany = alsoShowing(pass(MAX_BROWSER_GUEST_PASSES), pass(0));

    expect((await watchAs(sfu, slug, oneTooMany)).answer).toEqual(NEEDS_CODE);
    expect((await watchAs(sfu, slug, oneTooMany, CODE)).answer).toMatchObject(WATCHING);
  });
});

const scheduled = async (stores: Durable, request: { inviteCode?: string } = {}) => {
  const made = await stores.schedule.commit(
    createWebinar(
      { title: "Launch", scheduledStartAt: Date.now() - 60_000, linkSlug: "launch", ...request },
      { clientId: "conclave", createdBy: "ada.quill@example.test", defaultHostEmail: "ada.quill@example.test" },
    ),
  );
  if (!made.ok) throw new Error(made.message);
  return made.value.webinar;
};

const hostOf = async (sfu: Sfu, roomId: string) => {
  const host = await sit(sfu, person("Ada", "ada.quill@example.test"), { roomId, sessionId: "tab-ada", opens: true });
  await host.join();
  return host;
};

const drain = (sfu: Sfu) => forceDrainRooms(sfu.state, sfu.io, { message: "Moving", noticeMs: 0 });

describe("a speaker moved to the audience, once another SFU recovers the room", () => {
  const viewerIn = (sfu: Sfu, roomId: string) =>
    [...sfu.state.rooms.get(`conclave:${roomId}`)!.clients.values()].find((client) => client.isWebinarAttendee)!;

  const speakerOnStage = async (sfu: Sfu, host: Seat, roomId: string, slug: string, viewer: (room: string) => Viewer, code?: string) => {
    const audience = await watchAs(sfu, slug, viewer(slug), code);
    await host.ask("webinar:promoteAttendee", { userId: viewerIn(sfu, roomId).id });
    await audience.seat.heard("webinar:promoted");
    audience.seat.leave();
    const { who, sessionId, claims } = viewer(roomId);
    const seat = await sit(sfu, who, { roomId, sessionId, claims });
    await seat.join();
    return { seat, userId: (await seat.ask("sendChat", { content: "Hello" })).message.userId };
  };

  it.each([
    { kind: "an account", viewer: () => account("Ben") },
    { kind: "a guest", viewer: (room: string) => guestWithPass("Ben", room) },
    { kind: "a guest who names their own key", viewer: () => ({ ...guestNamed("Ben"), claims: { guestProof: "pass-of-Ben" } }) },
  ])("is still not asked for the code until the host removes them ($kind)", async ({ viewer }) => {
    const stores = durable();
    const [first, second] = [await startSfu(stores), await startSfu(stores)];
    const { id, roomId, linkSlug } = await scheduled(stores);
    const before = await hostOf(first, roomId);
    const speaker = await speakerOnStage(first, before, roomId, linkSlug, viewer);
    await stores.schedule.commit(updateWebinar(id, { inviteCode: CODE }, { email: null, isAdmin: true }));
    await advanceScheduledWebinars(first.state, Date.now(), () => {});
    await moveToAudience(before, speaker);
    await drain(first);

    const host = await hostOf(second, roomId);
    expect((await watch(second, linkSlug, "Eve")).answer).toEqual(NEEDS_CODE);
    const back = await watchAs(second, linkSlug, viewer(linkSlug));
    expect(back.answer).toMatchObject(WATCHING);

    await host.ask("kickUser", { userId: viewerIn(second, roomId).id });
    expect((await watchAs(second, linkSlug, viewer(linkSlug))).answer).toEqual(NEEDS_CODE);
    await drain(second);

    const third = await startSfu(stores);
    await hostOf(third, roomId);
    expect((await watchAs(third, linkSlug, viewer(linkSlug))).answer).toEqual(NEEDS_CODE);
  });

  it("is asked under every pass of their browser once the host removes them under one", async () => {
    const stores = durable();
    const [first, second] = [await startSfu(stores), await startSfu(stores)];
    const { roomId, linkSlug } = await scheduled(stores, { inviteCode: CODE });
    const before = await hostOf(first, roomId);
    const [onePass, otherPass] = [guestWithPass("Ben", linkSlug), guestWithPass("Ben-again", linkSlug)];
    await moveToAudience(
      before,
      await speakerOnStage(first, before, roomId, linkSlug, (room) => guestWithPass("Ben", room), CODE),
    );
    expect((await watchAs(first, linkSlug, alsoShowing(otherPass, onePass))).answer).toMatchObject(WATCHING);

    const host = await hostOf(second, roomId);
    expect((await watchAs(second, linkSlug, otherPass)).answer).toMatchObject(WATCHING);
    await host.ask("kickUser", { userId: viewerIn(second, roomId).id });

    expect((await watchAs(second, linkSlug, onePass)).answer).toEqual(NEEDS_CODE);
    expect((await watchAs(second, linkSlug, otherPass)).answer).toEqual(NEEDS_CODE);
  });

  it("is asked for the code in the next meeting there", async () => {
    const stores = durable();
    const [first, second] = [await startSfu(stores), await startSfu(stores)];
    const { roomId, linkSlug } = await scheduled(stores, { inviteCode: CODE });
    const before = await hostOf(first, roomId);
    await moveToAudience(before, await speakerOnStage(first, before, roomId, linkSlug, () => account("Ben"), CODE));
    await before.ask("admin:endRoom", { message: "Done", delayMs: 0 });
    await vi.waitFor(() => expect(first.state.rooms.size).toBe(0));

    await hostOf(second, roomId);
    expect((await watch(second, linkSlug, "Ben")).answer).toEqual(NEEDS_CODE);
  });
});
