import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HAS_TO_ASK_TO_JOIN } from "@conclave/meeting-core/host-commands";
import { config } from "../config/config.js";
import {
  closeRecordedCalls,
  durable,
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
const ADA = "ada.quill@example.test";
const BEN = "ben.ortega@example.test";
const EVE = "eve.marsh@example.test";

const idOf = async (seat: Seat): Promise<string> =>
  (await seat.ask("sendChat", { content: "Hello" })).message.userId;

const personOf = (seatId: string) => seatId.split("#")[0];

const ada = (sfu: Sfu, options: Partial<Parameters<typeof sit>[2]> = {}) =>
  sit(sfu, person("Ada", ADA), { roomId: ROOM, sessionId: "tab-ada", opens: true, ...options });
const ben = (sfu: Sfu, sessionId = "tab-ben", options: Partial<Parameters<typeof sit>[2]> = {}) =>
  sit(sfu, person("Ben", BEN), { roomId: ROOM, sessionId, ...options });

const passOf = (name: string, tab: string) => ({
  userId: `guest-gp_${name}.${tab}`,
  guestProof: `proof-of-${name}`,
  guestRoom: ROOM,
});
const gale = (sfu: Sfu, options: Partial<Parameters<typeof sit>[2]> = {}) =>
  sit(sfu, person("Gale"), { roomId: ROOM, sessionId: "tab-gale", claims: passOf("gale", "one"), ...options });

const guestsCall = async (sfu: Sfu) => {
  const host = await gale(sfu, { opens: true });
  await host.join();
  const admit = (userId: string) => host.ask("admitUser", { userId });
  const cohost = await ben(sfu);
  await letIn(host, cohost, admit);
  const cohostId = await idOf(cohost);
  await host.ask("promoteHost", { userId: cohostId });
  await cohost.heard("hostAssigned");
  return { host, cohost, admit, hostId: await idOf(host), cohostId };
};

const callOfTwo = async (sfu: Sfu) => {
  const host = await ada(sfu);
  await host.join();
  const member = await ben(sfu);
  await letIn(host, member, (userId) => host.ask("admitUser", { userId }));
  return { host, member, hostId: await idOf(host), memberId: await idOf(member) };
};

afterEach(async () => {
  await closeRecordedCalls();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the ID a signed-in person has in a meeting", () => {
  it("is the same in every tab and on every server, and differs between meetings", async () => {
    const [blue, green] = [await startSfu(), await startSfu()];
    const { host, hostId, memberId } = await callOfTwo(blue);
    expect(memberId).toMatch(/^person_[0-9a-f]{32}#tab-ben$/);
    expect(personOf(hostId)).not.toBe(personOf(memberId));

    const phone = await ben(blue, "phone");
    expect((await phone.join()).status).toBe("joined");
    expect(await idOf(phone)).toBe(`${personOf(memberId)}#phone`);
    expect(host.events.some((each) => each.event === "userJoined" && each.payload.userId === `${personOf(memberId)}#phone`)).toBe(true);

    expect((await callOfTwo(green)).memberId).toBe(memberId);
    const elsewhere = await ben(blue, "tab-ben", { roomId: "qrs-tuvw-xyz", opens: true });
    await elsewhere.join();
    expect(personOf(await idOf(elsewhere))).not.toBe(personOf(memberId));
  });

  it("comes from the account, whatever ID the join asks for", async () => {
    const sfu = await startSfu();
    const { host, hostId, memberId } = await callOfTwo(sfu);
    const eve = await sit(sfu, person("Eve", EVE), {
      roomId: ROOM,
      sessionId: "tab-eve",
      claims: { userId: personOf(hostId) },
    });
    const { hostUserIds } = await letIn(host, eve, (userId) => host.ask("admitUser", { userId }));
    const eveId = await idOf(eve);
    expect(personOf(eveId)).toMatch(/^person_/);
    expect([personOf(hostId), personOf(memberId)]).not.toContain(personOf(eveId));
    expect(hostUserIds).toEqual([hostId]);
  });

  it("stays with a webinar viewer who is brought on stage", async () => {
    const sfu = await startSfu();
    const { host } = await callOfTwo(sfu);
    await host.ask("webinar:updateConfig", { enabled: true, publicAccess: true });
    const { slug } = await host.ask("webinar:generateLink");
    const viewer = await sit(sfu, person("Eve", EVE), { roomId: slug, sessionId: "tab-eve", watches: true });
    await viewer.join();
    await viewer.ask("webinar:setHandRaised", { raised: true });
    const { queue } = await host.heard("webinar:handQueueChanged", (sent) => sent.queue.length > 0);
    await host.ask("webinar:promoteAttendee", { userId: queue[0].userId });
    viewer.leave();
    const onStage = await sit(sfu, person("Eve", EVE), { roomId: ROOM, sessionId: "tab-eve" });
    expect((await onStage.join()).status).toBe("joined");
    expect(await idOf(onStage)).toBe(queue[0].userId);
  });
});

describe("what a host decides about a person by their ID", () => {
  it("blocks every tab, lists the person by name, and lets them knock again once unblocked", async () => {
    const sfu = await startSfu();
    const { host, member, memberId } = await callOfTwo(sfu);
    const phone = await ben(sfu, "phone");
    await phone.join();

    const blocked = await host.ask("admin:blockUsers", { userKeys: [personOf(memberId)] });
    expect(blocked.kickedUserIds.sort()).toEqual([`${personOf(memberId)}#phone`, memberId].sort());
    expect(blocked.access.blockedUserKeys).toEqual([personOf(memberId)]);
    expect(blocked.access.names).toMatchObject({ [personOf(memberId)]: "Ben" });
    await member.heard("kicked");
    const again = await ben(sfu, "third");
    expect((await again.tell("joinRoom", { roomId: ROOM, sessionId: "third" })).error).toMatch(/not allowed/);

    await host.ask("admin:unblockUsers", { userKeys: [personOf(memberId)] });
    const back = await ben(sfu, "fourth");
    expect((await back.join()).status).toBe("waiting");
  });

  it("keeps a removed person out, whatever the host opens, until a host lets them back in", async () => {
    const sfu = await startSfu();
    const { host, member, memberId } = await callOfTwo(sfu);
    const joinAgain = async (tab: string) =>
      (await ben(sfu, tab)).tell("joinRoom", { roomId: ROOM, sessionId: tab });

    await host.ask("kickUser", { userId: memberId, keepOut: true });
    await member.heard("kicked");
    await host.heard("pendingUsersSnapshot", (sent) => sent.users.length === 0);
    expect((await joinAgain("second")).error).toMatch(/not allowed/);
    await host.ask("lockRoom", { locked: false });
    await host.ask("setNoGuests", { noGuests: true });
    await host.ask("setNoGuests", { noGuests: false });
    expect((await joinAgain("third")).error).toMatch(/not allowed/);
    expect(host.events.filter((each) => each.event === "userRequestedJoin")).toHaveLength(1);

    await host.ask("lockRoom", { locked: true });
    await host.ask("admin:allowUsers", { userKeys: [personOf(memberId)] });
    expect((await (await ben(sfu, "fourth")).join()).status).toBe("joined");
  });

  it("lets in an address the host typed before that person came, until the host takes it back", async () => {
    const sfu = await startSfu();
    const host = await ada(sfu);
    await host.join();
    const { allowed } = await host.ask("admin:allowUsers", { userKeys: ["Ben.Ortega@Example.test"] });
    expect(allowed).toEqual([expect.stringMatching(/^person_[0-9a-f]{32}$/)]);
    const member = await ben(sfu);
    expect((await member.join()).status).toBe("joined");
    expect(personOf(await idOf(member))).toBe(allowed[0]);

    await host.ask("admin:revokeAllowedUsers", { userKeys: allowed });
    member.leave();
    expect((await (await ben(sfu)).join()).status).toBe("waiting");
  });

  it("tells a host that a guest who never came here has to ask to join", async () => {
    const host = await ada(await startSfu());
    await host.join();
    expect(await host.tell("admin:allowUsers", { userKeys: ["guest-gp_nobody.one"] })).toMatchObject({
      success: false,
      code: HAS_TO_ASK_TO_JOIN,
    });
  });

  it("lets nobody but a current host remove someone", async () => {
    const sfu = await startSfu();
    const { host, member, hostId, memberId } = await callOfTwo(sfu);
    member.socket.emit("kickUser", { userId: hostId });
    expect(await idOf(member)).toBe(memberId);
    expect(await idOf(host)).toBe(hostId);

    await host.ask("promoteHost", { userId: memberId });
    await member.heard("hostAssigned");
    await host.ask("admin:blockUsers", { userKeys: [personOf(memberId)], kickPresent: false });
    await member.heard("hostRemoved");
    expect(await member.tell("kickUser", { userId: hostId })).toEqual({
      error: "Admin privileges required",
    });
    expect(await idOf(host)).toBe(hostId);
  });

  it("leaves the owner in the meeting and a host, whatever another host sends", async () => {
    const sfu = await startSfu();
    const { host, member, hostId, memberId } = await callOfTwo(sfu);
    await host.ask("promoteHost", { userId: memberId });
    await member.heard("hostAssigned");
    const owner = personOf(hostId);

    for (const [command, payload] of [
      ["kickUser", { userId: hostId }],
      ["admin:blockUsers", { userKeys: [owner] }],
      ["admin:revokeAllowedUsers", { userKeys: [owner] }],
      ["redirectUser", { userId: hostId, newRoomId: "qrs-tuvw-xyz" }],
      ["demoteHost", { userId: hostId }],
      ["admin:transferHost", { userId: memberId }],
    ] as const) {
      expect((await member.tell(command, payload)).error, command).toMatch(/owner/);
    }

    expect(await host.ask("lockRoom", { locked: false })).toMatchObject({ success: true });
    host.leave();
    const back = await ada(sfu, { opens: false });
    const { status, hostUserIds } = await back.join();
    expect(status).toBe("joined");
    expect(hostUserIds).toContain(hostId);
  });

  it("keeps a guest who opened the meeting in charge of it while they are away", async () => {
    const sfu = await startSfu();
    const { host, cohost, admit, hostId, cohostId } = await guestsCall(sfu);
    const eve = await sit(sfu, person("Eve", EVE), { roomId: ROOM, sessionId: "tab-eve" });
    await letIn(host, eve, admit);
    const eveId = await idOf(eve);
    host.leave();
    await cohost.heard("userLeft", (sent) => sent.userId === hostId);

    for (const userId of [cohostId, eveId]) {
      expect((await cohost.tell("admin:transferHost", { userId })).error).toMatch(/owner/);
    }
    expect((await cohost.tell("admin:blockUsers", { userKeys: [personOf(hostId)] })).error).toMatch(/owner/);

    const back = await gale(sfu);
    expect(await back.join()).toMatchObject({ status: "joined", hostUserId: hostId });
    expect((await cohost.tell("kickUser", { userId: hostId })).error).toMatch(/owner/);
    await back.ask("demoteHost", { userId: cohostId });
    await cohost.heard("hostRemoved");
  });

  it("keeps the meeting for the owner of its code, who has not come yet", async () => {
    const sfu = await startSfu();
    const owner = await ada(sfu, { claims: { createsCode: true } });
    await owner.join();
    owner.leave();
    await vi.waitFor(() => expect(sfu.state.rooms.size).toBe(0));
    const early = await ben(sfu, "tab-ben", { opens: true });
    await early.join();
    const earlyId = await idOf(early);

    for (const [command, payload] of [
      ["admin:blockUsers", { userKeys: [ADA] }],
      ["admin:revokeAllowedUsers", { userKeys: [ADA] }],
      ["admin:transferHost", { userId: earlyId }],
    ] as const) {
      expect((await early.tell(command, payload)).error, command).toMatch(/owner/);
    }

    const back = await ada(sfu, { opens: false });
    const { status, hostUserId } = await back.join();
    expect(status).toBe("joined");
    expect(hostUserId).toBe(await idOf(back));
  });

  it("does not let another host reach the person in charge through a second tab of theirs", async () => {
    const sfu = await startSfu();
    const { host, cohost, admit, hostId } = await guestsCall(sfu);
    const secondTab = await gale(sfu, {
      sessionId: "tab-old",
      claims: { userId: "guest-tab-old", guestProof: passOf("gale", "one").guestProof },
    });
    await letIn(host, secondTab, admit);
    const secondId = await idOf(secondTab);

    for (const [command, payload] of [
      ["kickUser", { userId: secondId }],
      ["kickUser", { userId: secondId, keepOut: true }],
      ["admin:blockUsers", { userKeys: [personOf(secondId)] }],
      ["admin:revokeAllowedUsers", { userKeys: [personOf(secondId)] }],
    ] as const) {
      expect((await cohost.tell(command, payload)).error, command).toMatch(/owner/);
    }
    expect(await idOf(host)).toBe(hostId);
  });

  it("keeps the person in charge in charge after another host turns away an old tab of theirs", async () => {
    const sfu = await startSfu();
    const { host, cohost, hostId } = await guestsCall(sfu);
    const oldTab = await gale(sfu, {
      sessionId: "tab-old",
      claims: { userId: "guest-tab-old", guestProof: passOf("gale", "one").guestProof },
    });
    expect((await oldTab.join()).status).toBe("waiting");
    const { userId } = await cohost.heard("userRequestedJoin", (sent) => sent.userId.includes("tab-old"));
    await cohost.ask("rejectUser", { userId });
    await oldTab.heard("joinRejected");

    host.leave();
    await cohost.heard("userLeft", (sent) => sent.userId === hostId);
    expect(await (await gale(sfu)).join()).toMatchObject({ status: "joined", hostUserId: hostId });
  });

  it("lets a host by configuration hand a guest's meeting to somebody else", async () => {
    const sfu = await startSfu();
    const { cohost, hostId, cohostId } = await guestsCall(sfu);
    const operator = await sit(sfu, person("Eve", EVE), {
      roomId: ROOM,
      sessionId: "tab-eve",
      claims: { isSuperAdmin: true },
    });
    await operator.join();

    await operator.ask("admin:transferHost", { userId: cohostId });
    await cohost.heard("hostChanged", (sent) => sent.hostUserId === cohostId);
    await cohost.ask("demoteHost", { userId: hostId });
  });

  it("makes a host a participant again at once, who stays in and may be made host again", async () => {
    const sfu = await startSfu();
    const { host, member, hostId, memberId } = await callOfTwo(sfu);
    await host.ask("promoteHost", { userId: memberId });
    await member.heard("hostAssigned");

    await host.ask("demoteHost", { userId: memberId });
    expect((await member.tell("lockRoom", { locked: false })).error).toBe("Admin privileges required");
    await member.heard("hostRemoved");
    await host.heard("adminUsersChanged", (sent) => String(sent.hostUserIds) === hostId);

    member.leave();
    const back = await ben(sfu);
    expect(await back.join()).toMatchObject({ status: "joined", hostUserIds: [hostId] });
    await host.ask("promoteHost", { userId: memberId });
    await back.heard("hostAssigned");
  });

  it("passes to somebody with an account when the only host leaves, though a guest came first", async () => {
    const sfu = await startSfu();
    const host = await ada(sfu);
    await host.join();
    const admit = (userId: string) => host.ask("admitUser", { userId });
    const guest = await sit(sfu, person("Gale"), { roomId: ROOM, sessionId: "tab-gale" });
    await letIn(host, guest, admit);
    const member = await ben(sfu);
    await letIn(host, member, admit);
    const memberId = await idOf(member);

    host.leave();
    await guest.heard("adminUsersChanged", (sent) => String(sent.hostUserIds) === memberId);
  });

  it("removes only the stay the host was shown, when the same tab leaves and comes back", async () => {
    const sfu = await startSfu();
    const { host, member, memberId } = await callOfTwo(sfu);
    const { stayId: shown } = await host.heard("userJoined", (sent) => sent.userId === memberId);
    member.leave();
    await host.heard("userLeft", (sent) => sent.userId === memberId);
    const back = await ben(sfu);
    expect((await back.join()).status).toBe("joined");
    expect(await idOf(back)).toBe(memberId);

    const late = await host.tell("kickUser", { userId: memberId, stayId: shown });
    expect(late).toEqual({ error: "They left since you asked." });
    expect(await idOf(back)).toBe(memberId);

    const { stayId: now } = await host.heard("userJoined", (sent) => sent.userId === memberId);
    await host.ask("kickUser", { userId: memberId, stayId: now });
    await back.heard("kicked");
  });

  it("still removes someone whose connection only dropped, and a host who reconnects is told the same stay", async () => {
    const sfu = await startSfu();
    const { host, member, memberId } = await callOfTwo(sfu);
    const { stayId: shown } = await host.heard("userJoined", (sent) => sent.userId === memberId);
    expect(shown).toEqual(expect.any(String));
    member.socket.io.engine.close();
    host.socket.io.engine.close();
    const hostBack = await ada(sfu);
    await hostBack.join();
    const back = await ben(sfu);
    await back.join();

    const { users } = await hostBack.heard("displayNameSnapshot");
    expect(users.find(({ userId }) => userId === memberId)?.stayId).toBe(shown);
    await hostBack.ask("kickUser", { userId: memberId, stayId: shown });
    await back.heard("kicked");
  });

  it("refuses an ID nobody in this meeting has", async () => {
    const sfu = await startSfu();
    const { host } = await callOfTwo(sfu);
    for (const event of ["admin:blockUsers", "admin:unblockUsers", "admin:allowUsers", "admin:revokeAllowedUsers"]) {
      expect(await host.tell(event, { userKeys: [`person_${"0".repeat(32)}`] })).toEqual({ error: "Invalid user key list" });
    }
  });

  it("reaches people who left recently and people the meeting still knows, and forgets the rest", async () => {
    const limitBefore = config.lobbyDecisionRecordLimit;
    config.lobbyDecisionRecordLimit = 3;
    try {
      const sfu = await startSfu();
      const { host, memberId } = await callOfTwo(sfu);
      const knock = async (name: string) => {
        const seat = await sit(sfu, person(name, `${name}@example.test`), { roomId: ROOM, sessionId: `tab-${name}` });
        expect((await seat.join()).status).toBe("waiting");
        const { userId } = await host.heard("userRequestedJoin", (sent) => sent.displayName === name);
        return { seat, userId };
      };
      const removed = await knock("removed");
      await host.ask("admin:blockUsers", { userKeys: [removed.userId] });
      const visitors: string[] = [];
      for (const name of ["one", "two", "three", "four", "five"]) {
        const { seat, userId } = await knock(name);
        seat.leave();
        await vi.waitFor(() => expect([...sfu.state.rooms.values()][0].waitingGuests()).toEqual([]));
        visitors.push(userId);
      }

      expect(await host.tell("admin:blockUsers", { userKeys: [visitors[0]] })).toEqual({ error: "Invalid user key list" });
      await host.ask("admin:blockUsers", { userKeys: [visitors[4]] });
      await host.ask("admin:unblockUsers", { userKeys: [removed.userId] });
      const { kickedUserIds } = await host.ask("admin:blockUsers", { userKeys: [personOf(memberId)] });
      expect(kickedUserIds).toEqual([memberId]);
      expect((await knock("one")).userId).toBe(visitors[0]);
      await host.ask("admin:blockUsers", { userKeys: [visitors[0]] });
    } finally {
      config.lobbyDecisionRecordLimit = limitBefore;
    }
  });

  it("keeps host, co-host and removals when another server takes the meeting over", async () => {
    const stores = durable();
    const first = await startSfu(stores);
    const host = await ada(first);
    const opened = await host.join();
    const member = await ben(first);
    const seated = await letIn(host, member, (userId) => host.ask("admitUser", { userId }));
    const memberId = await idOf(member);
    await host.ask("promoteHost", { userId: memberId });
    const eve = await sit(first, person("Eve", EVE), { roomId: ROOM, sessionId: "tab-eve" });
    await letIn(host, eve, (userId) => host.ask("admitUser", { userId }));
    const eveId = await idOf(eve);
    await host.ask("kickUser", { userId: eveId });
    await vi.waitFor(async () =>
      expect(JSON.stringify(await stores.recovery.read(`conclave:${ROOM}`))).toContain(EVE));

    const second = await startSfu(stores);
    const hostBack = await ada(second, { opens: false, claims: { allowRoomCreation: true } });
    const reopened = await hostBack.ask("joinRoom", { roomId: ROOM, sessionId: "tab-ada", roomRecoveryPass: opened.roomRecoveryPass });
    expect(reopened.hostUserId).toBe(opened.hostUserId);
    const memberBack = await ben(second);
    const returned = await memberBack.ask("joinRoom", { roomId: ROOM, sessionId: "tab-ben", roomRecoveryPass: seated.roomRecoveryPass });
    expect(returned).toMatchObject({ status: "joined" });
    expect(returned.hostUserIds).toContain(memberId);
    const eveBack = await sit(second, person("Eve", EVE), { roomId: ROOM, sessionId: "tab-eve" });
    expect((await eveBack.join()).status).toBe("waiting");
    const knock = await memberBack.heard("userRequestedJoin");
    expect(knock.userId).toBe(personOf(eveId));
    await memberBack.ask("admin:blockUsers", { userKeys: [knock.userId] });
    await eveBack.heard("joinRejected");
  });
});

describe("what people do under their ID", () => {
  it("gives the seat of a tab that joins again to the new connection", async () => {
    const sfu = await startSfu();
    const { member, memberId } = await callOfTwo(sfu);
    const reconnected = await ben(sfu);
    expect((await reconnected.join()).status).toBe("joined");
    expect(await idOf(reconnected)).toBe(memberId);
    await vi.waitFor(() => expect(member.socket.connected).toBe(false));
  });

  it("carries a private message to the two people in it", async () => {
    const sfu = await startSfu();
    const { host, member, hostId, memberId } = await callOfTwo(sfu);
    const eve = await sit(sfu, person("Eve", EVE), { roomId: ROOM, sessionId: "tab-eve" });
    await letIn(host, eve, (userId) => host.ask("admitUser", { userId }));
    const { message } = await host.ask("sendChat", { content: `/dm ${memberId} for you only` });
    expect(message).toMatchObject({ userId: hostId, dmTargetUserId: memberId, isDirect: true });
    expect(await member.heard("chatMessage", (sent) => sent.isDirect === true)).toMatchObject({ userId: hostId });
    await member.ask("sendChat", { content: "for everyone" });
    await eve.heard("chatMessage", (sent) => sent.content === "for everyone");
    expect(eve.events.some(({ payload }) => JSON.stringify(payload ?? null).includes("for you only"))).toBe(false);
  });

  it("seats each player in a game", async () => {
    const sfu = await startSfu();
    const { host, member, hostId, memberId } = await callOfTwo(sfu);
    await host.ask("game:start", { gameId: "wordle" });
    const shown = await member.heard("game:state", (sent) => sent.players.length === 2);
    expect(shown.players.map((player) => [player.id, player.name]).sort()).toEqual(
      [[hostId, "Ada"], [memberId, "Ben"]].sort(),
    );
  });

  it("leaves a room AI key with the person who added it", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubGlobal("fetch", async () => Response.json({ data: [] }));
    const sfu = await startSfu();
    const { host, member, memberId } = await callOfTwo(sfu);
    const eve = await sit(sfu, person("Eve", EVE), { roomId: ROOM, sessionId: "tab-eve" });
    await letIn(host, eve, (userId) => host.ask("admitUser", { userId }));
    const key = { roomId: ROOM, provider: "openai", apiKey: `sk-${"a".repeat(48)}` };
    const { state } = await member.ask("ai:configure", key);
    expect(state.openai).toEqual({ source: "room", ownerId: memberId });
    expect(await eve.tell("ai:configure", { ...key, remove: true })).toHaveProperty("error");
    await ben(sfu).then((again) => again.join().then(() => again.ask("ai:configure", { roomId: ROOM, provider: "openai", remove: true })));
  });

  it("names the speaker in live notes by the seat the others see", async () => {
    vi.stubEnv("TRANSCRIPT_WORKER_URL", "http://127.0.0.1:9");
    const sfu = await startSfu();
    const { member, memberId } = await callOfTwo(sfu);
    const { token } = await member.ask("transcript:getToken");
    expect(jwt.decode(token)).toMatchObject({ sub: memberId, userId: memberId, displayName: "Ben" });
  });
});
