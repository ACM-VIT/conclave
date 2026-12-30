import { format } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthorityClient } from "@conclave/apps-sdk/authority";
import { pollsContract } from "@conclave/apps-sdk/polls/core";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { config } from "../config/config.js";
import { MAIL_WORKER_SECRET, startMailWorker } from "./support/mailWorker.js";
import { closeRecordedCalls, leaks, letIn, operate, person, reads, sit, startSfu } from "./support/recordedCall.js";
import { signedAnswer } from "./support/signedAnswer.js";

vi.hoisted(() => {
  process.env.SFU_LOG_LEVEL = "debug";
});
vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));
vi.mock("../server/browserServiceClient.js", async (original) => ({
  ...(await original<object>()),
  getBrowserServiceCapabilities: async () => ({ provider: "chromium", audio: false, video: false, agentic: false }),
  callBrowserService: async () => ({ success: true, session: { noVncUrl: "https://browser.test/vnc", provider: "chromium" } }),
}));

const ROOM = "abc-mnop-xyz";
const audio = {
  codecs: [{ mimeType: "audio/opus", payloadType: 111, clockRate: 48_000, channels: 2, parameters: {}, rtcpFeedback: [] }],
  encodings: [{ ssrc: 1 }],
  headerExtensions: [],
  rtcp: {},
};
const video = {
  codecs: [{ mimeType: "video/VP8", payloadType: 96, clockRate: 90_000, parameters: {}, rtcpFeedback: [] }],
  encodings: [{ ssrc: 2 }],
  headerExtensions: [],
  rtcp: {},
};

let mail: Awaited<ReturnType<typeof startMailWorker>>;
let logged: string[];
const loggedWith = (...secrets: string[]) =>
  logged.filter((line) => secrets.some((secret) => new RegExp(`\\b${secret.replace(/[.+]/g, "\\$&")}\\b`).test(line)));

beforeEach(async () => {
  logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...line) => void logged.push(format(...line)));
  }
  mail = await startMailWorker();
  vi.stubEnv("TRANSCRIPT_WORKER_URL", "http://127.0.0.1:9");
  vi.stubEnv("SCHEDULING_EMAIL_WORKER_URL", mail.url);
  vi.stubEnv("SCHEDULING_EMAIL_WORKER_SECRET", MAIL_WORKER_SECRET);
});

afterEach(async () => {
  await closeRecordedCalls();
  await mail.stop();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the recorder", () => {
  it.each([
    ["plain text", (email: string) => `hello ${email}!`],
    ["capitals", (email: string) => email.toUpperCase()],
    ["a URL", (email: string) => `/w/room?as=${encodeURIComponent(email)}`],
    ["twice encoded in a URL", (email: string) => encodeURIComponent(encodeURIComponent(email))],
    ["JSON inside JSON", (email: string) => JSON.stringify({ body: JSON.stringify({ id: `${email}#tab` }) })],
    ["base64", (email: string) => Buffer.from(email).toString("base64")],
    ["the claims of a token", (email: string) => `a.${Buffer.from(JSON.stringify({ sub: `${email}#tab` })).toString("base64url")}.b`],
  ])("finds an email in %s", (_, hide) => {
    expect(reads(hide("ada.quill+call@example.test"), "ada.quill+call@example.test")).toBe(true);
    expect(reads(hide("someone.else@example.test"), "ada.quill+call@example.test")).toBe(false);
  });
});

describe("what each device in a meeting receives", () => {
  it("never holds another person's email", async () => {
    const sfu = await startSfu();
    const ada = person("Ada", "ada.quill+call@example.test");
    const ben = person("ben.ortega@example.test", "ben.ortega@example.test");
    const cy = person("Cy");
    const dee = person("Dee");
    const eve = person("Eve", "eve.marsh@example.test");
    const olive = person("Olive", "olive.watch@example.test");
    const people = [ada, ben, cy, dee, eve, olive];

    const host = await sit(sfu, ada, { roomId: ROOM, sessionId: "tab-ada", opens: true });
    const opened = await host.join();
    expect(opened.status).toBe("joined");
    const member = await sit(sfu, ben, { roomId: ROOM, sessionId: "tab-ben" });
    await letIn(host, member, (userId) => host.ask("admitUser", { userId }));
    const guest = await sit(sfu, cy, { roomId: ROOM, sessionId: "tab-cy" });
    await letIn(host, guest, () => host.ask("admin:admitAllPending"));
    const visitor = await sit(sfu, dee, { roomId: ROOM, sessionId: "tab-dee" });
    await letIn(host, visitor, (userId) => host.ask("admin:allowUsers", { userKeys: [userId] }));

    const desk = await operate(sfu, olive);
    await desk.ask("admin:watchRoom", { channelId: `conclave:${ROOM}` });

    const said = (await member.ask("sendChat", { content: "Hello all" })).message;
    const memberId: string = said.userId;
    const hostId: string = (await host.ask("sendChat", { content: "Hello", replyTo: { id: said.id } })).message.userId;
    await host.ask("sendChat", { content: `/dm ${memberId} only for Ben` });
    await member.ask("sendChat", { content: `/dm ${hostId} only for Ada` });
    await guest.ask("chat:react", { messageId: said.id, emoji: "👍" });
    await guest.ask("sendReaction", { emoji: "👍" });
    await member.ask("setHandRaised", { raised: true });
    await member.tell("updateDisplayName", { displayName: "Ben ben.ortega@example.test" });
    const whisper = await member.heard("chatMessage", (sent) => sent.isDirect === true);
    expect(JSON.stringify(guest.person.received)).not.toContain("only for Ben");

    const report = (target: object) => ({ target, reason: "harassment" });
    await guest.ask("report:submit", report({ kind: "participant", userId: memberId }));
    await visitor.ask("report:submit", report({ kind: "message", messageId: said.id }));
    await member.ask("report:submit", report({ kind: "message", messageId: whisper.id }));
    expect(mail.mailed.map(({ text }) => text.match(/[^\s(]+@example\.test/g))).toEqual([
      ["ben.ortega@example.test"],
      ["ben.ortega@example.test"],
      ["ada.quill+call@example.test", "ben.ortega@example.test", "ben.ortega@example.test"],
    ]);
    expect(JSON.stringify(mail.mailed)).not.toContain("person_");
    for (const [seat, target] of [
      [member, { kind: "participant", userId: memberId }],
      [guest, { kind: "message", messageId: whisper.id }],
      [visitor, { kind: "participant", userId: "ben.ortega@example.test#tab-ben" }],
    ] as const) {
      expect((await seat.tell("report:submit", report(target))).error).toBeTruthy();
    }
    mail.answerWith("refuse");
    expect((await host.tell("report:submit", report({ kind: "participant", userId: memberId }))).error).toBeTruthy();

    for (const [seat, tracks] of [[member, [audio, video]], [host, [audio]]] as const) {
      await seat.ask("createProducerTransport");
      for (const rtpParameters of tracks) {
        const kind = rtpParameters === audio ? "audio" : "video";
        const { producerId } = await seat.ask("produce", { kind, rtpParameters, appData: { type: "webcam" } });
        await guest.heard("newProducer", (sent) => sent.producerId === producerId);
      }
    }
    const shared = await member.ask("produce", { kind: "video", rtpParameters: video, appData: { type: "screen" } });
    await guest.ask("getProducers");
    await host.ask("closeRemoteProducer", { producerId: shared.producerId });
    await host.ask("admin:muteUserAudio", { userId: memberId });
    await host.ask("muteAll");

    await host.ask("admin:getRoomState");
    await host.ask("admin:getParticipants");
    await host.ask("admin:getPendingUsers");
    await host.ask("admin:getRoomsDetailed");
    await host.ask("getRooms");
    await host.ask("meeting:updateConfig", { inviteCode: "open-sesame" });
    await host.ask("meeting:updateConfig", { inviteCode: null });
    await host.ask("admin:clearRaisedHands");
    await host.ask("admin:broadcastNotice", { message: "Welcome", level: "info" });
    await host.ask("admin:getAccessLists");
    for (const [event, payload] of [
      ["kickUser", { userId: "nobody" }],
      ["admitUser", { userId: "nobody" }],
      ["promoteHost", { userId: "nobody" }],
    ] as const) {
      const refused = await host.tell(event, payload);
      expect(refused.error, `${event} ${JSON.stringify(refused)}`).toBeTruthy();
    }

    expect((await desk.ask("admin:findUser", { query: "ben.ortega@example.test" })).matches).toHaveLength(1);
    await desk.heard("admin:room", (sent) => JSON.stringify(sent).includes(memberId));

    await host.ask("game:start", { gameId: "wordle" });
    await member.ask("game:getState");
    await member.ask("game:move", { move: { type: "guess", guess: "crane" } }).catch(() => null);
    await host.ask("game:end");

    await host.ask("apps:open", { appId: "whiteboard" });
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const sync = { appId: "whiteboard", syncMessage: Y.encodeStateVector(doc) };
    await member.ask("apps:yjs:sync", sync);
    awareness.setLocalStateField("user", { id: memberId, name: "Ben" });
    doc.getMap("authors").set(memberId, { id: memberId, name: "Ben" });
    member.socket.emit("apps:awareness", {
      appId: "whiteboard",
      awarenessUpdate: encodeAwarenessUpdate(awareness, [doc.clientID]),
    });
    await member.ask("apps:yjs:update", { appId: "whiteboard", update: Y.encodeStateAsUpdate(doc) });
    await guest.heard("apps:awareness");
    await guest.ask("apps:yjs:sync", sync);
    await guest.ask("apps:getState");
    awareness.destroy();
    doc.destroy();

    await host.ask("apps:open", { appId: "polls" });
    const books = [host, member, guest].map((seat) => {
      const client = new AuthorityClient({ socket: seat.socket, ackTimeoutMs: 2_000 });
      const session = client.open(pollsContract);
      client.joined();
      return session;
    });
    await vi.waitFor(() => expect(books.every((book) => book.getState().kind === "ready")).toBe(true));
    const poll = await books[0].act("create", { question: "Lunch?", options: ["Tea", "Coffee"] });
    if (!poll.ok) throw new Error(poll.code);
    await vi.waitFor(async () =>
      expect((await books[1].act("vote", { pollId: poll.value.pollId, optionIds: ["o1"] })).ok).toBe(true));

    await member.ask("ai:settings");
    vi.stubGlobal("fetch", async () => Response.json({}));
    await host.ask("ai:configure", { roomId: ROOM, provider: "sarvam", apiKey: `sk_${"a".repeat(40)}` });
    vi.unstubAllGlobals();
    await guest.ask("ai:settings");
    await member.ask("transcript:getToken");
    await host.ask("browser:launch", { url: "https://example.org" });
    await guest.ask("browser:getState");

    const asked = (await member.ask("sendChat", { content: "@Conclave who is here?" })).message;
    await member.ask("conclave:authorize", { id: "answer-1", questionMessageId: asked.id });
    member.socket.emit("conclaveAnswer", signedAnswer({
      id: "answer-1",
      roomId: ROOM,
      channelId: `conclave:${ROOM}`,
      requesterUserId: memberId,
      questionMessageId: asked.id,
      content: "Four people",
      done: true,
      timestamp: Date.now(),
      expiresAt: Date.now() + 60_000,
    }));
    await guest.heard("conclaveMessage");

    await host.ask("promoteHost", { userId: memberId });
    const secondTab = await sit(sfu, ben, { roomId: ROOM, sessionId: "tab-ben-2" });
    expect((await secondTab.join()).status).toBe("joined");
    member.leave();
    await guest.heard("userLeft", (sent) => sent.userId === memberId);
    const back = await sit(sfu, ben, { roomId: ROOM, sessionId: "tab-ben" });
    expect((await back.join()).hostUserIds).toContain(memberId);

    await host.ask("webinar:updateConfig", { enabled: true, publicAccess: true });
    const { slug } = await host.ask("webinar:generateLink");
    const viewer = await sit(sfu, eve, { roomId: slug, sessionId: "tab-eve", watches: true });
    expect((await viewer.join()).status).toBe("joined");
    await viewer.ask("webinar:setHandRaised", { raised: true });
    await viewer.tell("webinar:qa:submit", { question: "Will there be slides?" });
    const { queue } = await host.heard("webinar:handQueueChanged", (sent) => sent.queue.length > 0);
    await host.ask("webinar:promoteAttendee", { userId: queue[0].userId });
    await viewer.heard("webinar:promoted");
    viewer.leave();
    const onStage = await sit(sfu, eve, { roomId: ROOM, sessionId: "tab-eve" });
    expect((await onStage.join()).status).toBe("joined");
    await guest.heard("userJoined", (sent) => sent.userId === queue[0].userId);
    await host.ask("webinar:demoteParticipant", { userId: queue[0].userId });

    await host.ask("admin:blockUsers", { userKeys: ["eve.marsh@example.test"] });
    await host.ask("admin:unblockUsers", { userKeys: ["eve.marsh@example.test"] });
    await host.ask("admin:revokeAllowedUsers", { userKeys: ["tab-dee", "guest-tab-dee"] });
    await host.ask("admin:transferHost", { userId: memberId });
    await back.ask("kickUser", { userId: hostId });
    await back.ask("admin:endRoom", {});

    for (const each of people) expect(each.received.length).toBeGreaterThan(10);
    expect(leaks(people)).toEqual([]);

    expect(logged.length).toBeGreaterThan(20);
    expect(loggedWith(...people.flatMap(({ name, email }) => (email ? [name, email] : [name])))).toEqual([]);
    expect(loggedWith("Hello", "only for", "Four people", "slides")).toEqual([]);
  }, 60_000);

  it("never holds the start of an address that a client cut to the length of a name", async () => {
    const sfu = await startSfu();
    const host = await sit(sfu, person("Ada", "ada.quill@example.test"), { roomId: ROOM, sessionId: "tab-ada", opens: true });
    await host.join();
    let tab = 0;
    const nameShown = async (email: string, account: string, sent: string) => {
      tab += 1;
      await host.ask("admin:allowUsers", { userKeys: [email] });
      const seat = await sit(sfu, person(account, email), { roomId: ROOM, sessionId: `tab-${tab}` });
      await seat.ask("joinRoom", { roomId: ROOM, sessionId: `tab-${tab}`, displayName: sent });
      const id: string = (await seat.ask("sendChat", { content: "Hello" })).message.userId;
      const { displayName } = await host.heard("userJoined", (joined) => joined.userId === id);
      const renamed = await seat.tell("updateDisplayName", { displayName: sent });
      expect(Boolean(renamed.error), `${sent} as a new name`).toBe(displayName !== sent);
      seat.leave();
      await host.heard("userLeft", (left) => left.userId === id);
      return displayName;
    };
    const local = "Bartholomew.Montgomery-Fitzgerald.the.Third";
    const long = `${local}@example.test`;
    const short = "bartholomew.montgomery-fitzger@example.test";

    expect(await nameShown(long, long, long.slice(0, 40))).toBe("Participant");
    expect(await nameShown(long.toLowerCase(), "Bart", long.slice(0, 40))).toBe("Bart");
    expect(await nameShown(short, short, short.slice(0, 40))).toBe("Participant");
    expect(await nameShown(short, short, short.slice(0, 32))).toBe("Participant");
    const both = `Bartholomew Montgomery ${long}`;
    expect(await nameShown(long, both, both.slice(0, 40))).toBe("Participant");

    expect(await nameShown("ada@example.test", "ada@example.test", "Ada")).toBe("Ada");
    const written = "Bartholomew Montgomery Fitzgerald the 3rd".slice(0, 40);
    expect(await nameShown(long, written, written)).toBe(written);
  }, 30_000);
});

it("a booking writes the host's address to no log", async () => {
  const sfu = await startSfu();
  for (const path of ["/scheduled-meetings", "/scheduled-webinars"]) {
    const { status } = await fetch(`${sfu.url}${path}`, {
      method: "POST",
      headers: {
        "x-sfu-secret": config.sfuSecret,
        "x-sfu-client": "conclave",
        "x-user-id": "ada",
        "x-user-email": "ada.quill@example.test",
        "x-user-name": "Ada",
        "content-type": "application/json",
      },
      body: JSON.stringify({ title: "Launch", scheduledStartAt: Date.now() + 86_400_000 }),
    });
    expect(status).toBe(201);
  }
  expect(loggedWith("created")).toHaveLength(2);
  expect(loggedWith("Ada", "ada.quill@example.test", "Launch")).toEqual([]);
});
