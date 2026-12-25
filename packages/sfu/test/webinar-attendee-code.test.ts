import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeRecordedCalls,
  letIn,
  person,
  sit,
  startSfu,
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

const watch = async (sfu: Sfu, slug: string, name: string, webinarInviteCode?: string) => {
  const seat = await sit(sfu, person(name, `${name.toLowerCase()}@example.test`), {
    roomId: slug,
    sessionId: `tab-${name}`,
    watches: true,
  });
  const answer = await seat.tell("joinRoom", {
    roomId: slug,
    sessionId: `tab-${name}`,
    ...(webinarInviteCode ? { webinarInviteCode } : {}),
  });
  return { seat, answer };
};

const loseConnection = async (sfu: Sfu, seat: Seat) => {
  const room = sfu.state.rooms.get(`conclave:${ROOM}`)!;
  const pending = room.pendingDisconnects.size;
  seat.socket.io.engine.close();
  await vi.waitFor(() => expect(room.pendingDisconnects.size).toBe(pending + 1));
};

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
