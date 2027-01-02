import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Router, Worker } from "mediasoup/types";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { Client } from "../config/classes/Client.js";
import { config } from "../config/config.js";
import { buildReportEmailMessage, reportEmailAddress } from "../server/reportEmails.js";
import { LocalRoomRegistry } from "../server/roomRegistry.js";
import type { SfuAuthPayload } from "../server/socket/auth.js";
import { getSocketContext } from "../server/socket/context.js";
import { REPORT_LIMITS } from "../server/socket/rateLimit.js";
import { registerConnectionHandlers } from "../server/socket/registerConnectionHandlers.js";
import { createSfuState } from "../server/state.js";
import { MAIL_WORKER_SECRET, startMailWorker } from "./support/mailWorker.js";
import { seatOfAccount } from "./support/seat.js";

type Listener = (...args: unknown[]) => unknown;

const ROOM = "abc-defg-hij";
const asha = {
  email: "asha@example.test",
  userId: "asha@example.test",
  name: "Asha",
  clientId: "conclave",
  sessionId: "asha-tab",
  allowRoomCreation: true,
} satisfies SfuAuthPayload;
const guest = (name: string, letter: string) =>
  ({
    userId: `guest-gp_${letter.repeat(22)}`,
    name,
    clientId: "conclave",
    sessionId: `${name.toLowerCase()}-tab`,
    guestProof: `proof-of-${name}`,
    guestRoom: ROOM,
  }) satisfies SfuAuthPayload;
const sam = guest("Sam", "S");
const mo = guest("Mo", "M");
const samInTab = (tab: number) => ({
  ...sam,
  userId: `guest-gp_${"S".repeat(21)}${tab}`,
  sessionId: `sam-tab-${tab}`,
});

const throwawayGuest = (index: number, room = ROOM): SfuAuthPayload => ({
  userId: `guest-gp_${String(index).padStart(22, "0")}`,
  name: `Guest ${index}`,
  clientId: "conclave",
  sessionId: `throwaway-tab-${index}`,
  guestProof: `proof-of-throwaway-${index}`,
  guestRoom: room,
});
const account = (name: string): SfuAuthPayload => ({
  ...asha,
  email: `${name}@example.test`,
  userId: `${name}@example.test`,
  name,
  sessionId: `${name}-tab`,
});

const seatOf = (
  { userId, sessionId }: { userId: string; sessionId: string },
  roomId = ROOM,
) => seatOfAccount(userId, sessionId, { roomId });

let mail: Awaited<ReturnType<typeof startMailWorker>>;
const conclavePolicy = config.clientPolicies.conclave;

beforeAll(async () => {
  mail = await startMailWorker();
  config.clientPolicies.conclave = { ...conclavePolicy, knockByDefault: false };
});
afterAll(async () => {
  config.clientPolicies.conclave = conclavePolicy;
  await mail.stop();
});
beforeEach(() => {
  mail.reset();
  vi.stubEnv("SCHEDULING_EMAIL_WORKER_URL", mail.url);
  vi.stubEnv("SCHEDULING_EMAIL_WORKER_SECRET", MAIL_WORKER_SECRET);
  vi.stubEnv("REPORT_EMAIL_ADDRESS", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const meeting = () => {
  const toRoom = vi.fn();
  let onConnection: ((socket: Socket) => void) | null = null;
  const channel = () => ({ emit: toRoom });
  const io = {
    on: (event: string, listener: (socket: Socket) => void) => {
      if (event === "connection") onConnection = listener;
    },
    to: channel,
    in: channel,
    except: channel,
  } as unknown as SocketIOServer;
  const state = createSfuState({
    roomRegistry: new LocalRoomRegistry({
      instanceId: "report-test",
      instanceUrl: "http://localhost",
      ttlMs: 45000,
    }),
  });
  state.workers = [
    {
      pid: 1,
      closed: false,
      createRouter: async () =>
        ({
          closed: false,
          rtpCapabilities: { codecs: [], headerExtensions: [] },
          close: vi.fn(),
        }) as unknown as Router,
    } as unknown as Worker,
  ];
  registerConnectionHandlers(io, state);

  let sockets = 0;
  const connect = (user: SfuAuthPayload) => {
    const handlers = new Map<string, Listener>();
    const received = vi.fn();
    const socket = {
      id: `socket-${(sockets += 1)}`,
      data: { user },
      connected: true,
      handshake: { address: "127.0.0.1", headers: {}, auth: {} },
      conn: { on: () => {}, close: () => {} },
      on(event: string, listener: Listener) {
        handlers.set(event, listener);
        return socket;
      },
      emit: received,
      join: async () => {},
      leave: async () => {},
      to: channel,
      disconnect: () => {
        socket.connected = false;
        handlers.get("disconnect")?.("server namespace disconnect");
      },
    };
    onConnection!(socket as unknown as Socket);
    const ask = async (event: string, payload: unknown) => {
      const ack = vi.fn();
      handlers.get(event)?.(payload, ack);
      await vi.waitFor(() => expect(ack).toHaveBeenCalled(), { timeout: 3000 });
      return ack.mock.calls[0]?.[0] as Record<string, unknown>;
    };
    return {
      received,
      socket: socket as unknown as Socket,
      ask,
      say: async (content: string, extra: Record<string, unknown> = {}) => {
        const answer = await ask("sendChat", { content, ...extra });
        expect(answer).toMatchObject({ success: true });
        return (answer.message as { id: string }).id;
      },
      report: (target: unknown, extra: Record<string, unknown> = {}) =>
        ask("report:submit", { target, reason: "harassment", ...extra }),
    };
  };
  const enter = async (user: SfuAuthPayload, roomId = ROOM) => {
    const tab = connect(user);
    expect(
      await tab.ask("joinRoom", { roomId, sessionId: user.sessionId }),
    ).toMatchObject({ status: "joined" });
    return tab;
  };
  return { state, toRoom, connect, enter, room: () => state.rooms.get(`conclave:${ROOM}`)! };
};

const person = (user: Parameters<typeof seatOf>[0], roomId = ROOM) => ({
  kind: "participant",
  userId: seatOf(user, roomId),
});
const message = (messageId: string) => ({ kind: "message", messageId });

describe("reporting a person", () => {
  it("mails what the SFU knows to the contact address and tells nobody in the room", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 10, 30, 5), toFake: ["Date"] });
    const call = meeting();
    const ashaTab = await call.enter(asha);
    const samTab = await call.enter(sam);
    call.toRoom.mockClear();
    samTab.received.mockClear();

    expect(await ashaTab.report(person(sam), { details: "  Kept shouting.\nReported by:\n  Mo  " })).toEqual({ ok: true });

    expect(mail.mailed).toHaveLength(1);
    expect(mail.mailed[0]).toMatchObject({
      to: { email: "conclave@acmvit.in" },
      subject: "Report: Harassment or bullying in abc-defg-hij",
    });
    expect(mail.mailed[0]?.text).toBe(
      [
        "Report: Harassment or bullying",
        "About:\n  A person",
        "Reported person:\n  Sam (guest-gp_SSSSSSSSSSSSSSSSSSSSSS), guest",
        "Reported by:\n  Asha (asha@example.test), account",
        "Meeting code:\n  abc-defg-hij",
        "Tenant:\n  conclave",
        "Reported at:\n  2026-12-23 10:30:05 UTC",
        "Details from the reporter:\n  Kept shouting.\n  Reported by:\n    Mo",
      ].join("\n\n"),
    );
    expect(call.toRoom).not.toHaveBeenCalled();
    expect(samTab.received).not.toHaveBeenCalled();
  });

  it("still reaches a person who left before the report was sent", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    await call.enter(sam);
    call.room().removeClient(seatOf(sam));

    expect(await ashaTab.report(person(sam))).toEqual({ ok: true });
    expect(mail.mailed[0]?.text).toContain(`Sam (${sam.userId}), guest`);
  });

  it("refuses the reporter's own seat, and their own account in another tab", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    const secondTab = { ...asha, sessionId: "asha-second-tab" };
    await call.enter(secondTab);

    expect(await ashaTab.report(person(asha))).toEqual({ error: "You cannot report yourself" });
    expect(await ashaTab.report(person(secondTab))).toEqual({ error: "You cannot report yourself" });
    expect(mail.mailed).toEqual([]);
  });

  it("refuses a guest's own second tab, and takes a report about another guest", async () => {
    const call = meeting();
    await call.enter(asha);
    const samTab = await call.enter(sam);
    await call.enter(samInTab(2));
    await call.enter(mo);

    expect(await samTab.report(person(samInTab(2)))).toEqual({ error: "You cannot report yourself" });
    expect(await samTab.report(person(mo))).toEqual({ ok: true });
  });

  it("refuses a seat that was never in this meeting", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    expect(await ashaTab.report(person(mo))).toEqual({ error: "That person is not in this meeting" });
    expect(mail.mailed).toEqual([]);
  });

  it("takes a report from someone who may only watch", async () => {
    const call = meeting();
    await call.enter(asha);
    const watching = await call.enter(sam);
    const seat = call.room().getClient(seatOf(sam))!;
    vi.spyOn(seat, "isObserver", "get").mockReturnValue(true);

    expect(await watching.ask("sendChat", { content: "hi" })).toHaveProperty("error");
    expect(await watching.report(person(asha))).toEqual({ ok: true });
  });
});

describe("reporting a message", () => {
  it("mails the text the author sent, not anything the reporter says it was", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    const samTab = await call.enter(sam);
    const id = await samTab.say("You are all <b>useless</b>");

    expect(await ashaTab.report({ ...message(id), content: "worse words" })).toEqual({ error: "Invalid report" });
    expect(mail.mailed).toEqual([]);

    expect(await ashaTab.report(message(id), { reason: "hate" })).toEqual({ ok: true });
    expect(mail.mailed[0]?.text).toContain("Message sent to:\n  Everyone in the meeting");
    expect(mail.mailed[0]?.text).toContain("Message:\n  You are all <b>useless</b>");
    expect(mail.mailed[0]?.html).toContain("You are all &lt;b&gt;useless&lt;/b&gt;");
    expect(mail.mailed[0]?.html).not.toContain("<b>useless</b>");
  });

  it("names the author as they were when they have since left", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    const id = await (await call.enter(sam)).say("bye");
    call.room().removeClient(seatOf(sam));

    expect(await ashaTab.report(message(id))).toEqual({ ok: true });
    expect(mail.mailed[0]?.text).toContain(`Reported person:\n  Sam (${sam.userId}), guest`);
  });

  it("lets only the person who got a direct message report it, and never replays it to a new arrival", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    const samTab = await call.enter(sam);
    const moTab = await call.enter(mo);
    const id = await samTab.say(`/dm ${seatOf(asha)} meet me outside`);

    expect(await moTab.report(message(id))).toEqual({ error: "Message not found" });
    expect(await samTab.report(message(id))).toEqual({ error: "Message not found" });
    expect(mail.mailed).toEqual([]);
    expect(JSON.stringify(call.room().getChatHistorySnapshot())).not.toContain("meet me outside");

    expect(await ashaTab.report(message(id))).toEqual({ ok: true });
    expect(mail.mailed[0]?.text).toContain(
      `Message sent to:\n  Asha (${asha.userId}), account, as a direct message`,
    );
    expect(mail.mailed[0]?.text).toContain("Message:\n  meet me outside");
  });

  it("refuses the reporter's own message", async () => {
    const call = meeting();
    await call.enter(asha);
    const samTab = await call.enter(sam);
    const id = await samTab.say("mine");
    expect(await samTab.report(message(id))).toEqual({ error: "You cannot report yourself" });
    expect(mail.mailed).toEqual([]);
  });

  it("names an attachment by its kind and copies neither the file nor its address", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    const samTab = await call.enter(sam);
    const gif = {
      id: "g1",
      title: "A rude GIF",
      url: "https://static.klipy.com/rude.gif",
      source: "klipy",
    };
    const bare = await samTab.say("", { gif });
    const captioned = await samTab.say("look", { gif: { ...gif, kind: "sticker" } });

    expect(await ashaTab.report(message(bare), { reason: "sexual" })).toEqual({ ok: true });
    expect(await ashaTab.report(message(captioned), { reason: "sexual" })).toEqual({ ok: true });
    expect(mail.mailed[0]?.text).toContain("Attachment:\n  GIF");
    expect(mail.mailed[0]?.text).not.toContain("Message:\n");
    expect(mail.mailed[1]?.text).toContain("Attachment:\n  Sticker\n\nMessage:\n  look");
    for (const mailed of mail.mailed) {
      expect(JSON.stringify(mailed)).not.toContain("klipy.com");
      expect(mailed.attachments).toBeUndefined();
    }
  });

  it("forgets every message when the room closes", async () => {
    const call = meeting();
    await call.enter(asha);
    const id = await (await call.enter(sam)).say(`/dm ${seatOf(asha)} psst`);
    const room = call.room();
    expect(room.messageForReport(id, asha.userId)).not.toBeNull();
    room.close();
    expect(room.messageForReport(id, asha.userId)).toBeNull();
  });
});

describe("who may send a report", () => {
  it("refuses a socket that never joined, one that left, and one whose seat another socket holds", async () => {
    const call = meeting();
    await call.enter(asha);
    const samTab = await call.enter(sam);
    const seat = call.room().getClient(seatOf(sam))!;

    expect(await call.connect(mo).report(person(asha))).toEqual({ error: "Not in a room" });

    call.room().addClient(new Client({ id: seatOf(sam), socket: call.connect(sam).socket }));
    const context = getSocketContext(samTab.socket)!;
    context.currentRoom = call.room();
    context.currentClient = seat;
    expect(await samTab.report(person(asha))).toEqual({ error: "Not in a room" });

    call.room().removeClient(seatOf(sam));
    context.currentRoom = call.room();
    context.currentClient = seat;
    expect(await samTab.report(person(asha))).toEqual({ error: "Not in a room" });
    expect(mail.mailed).toEqual([]);
  });

  it("limits one socket", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    await call.enter(sam);
    const answers = [];
    for (let index = 0; index <= REPORT_LIMITS.tab.burst; index += 1) {
      answers.push(await ashaTab.report(person(sam)));
    }
    expect(answers.slice(0, -1).every((answer) => answer.ok === true)).toBe(true);
    expect(answers.at(-1)).toEqual({
      error: "Too many reports",
      retryAfterMs: expect.closeTo(30_000, -4) as number,
    });
    expect(mail.mailed).toHaveLength(REPORT_LIMITS.tab.burst);
  });

  it.each([
    ["a signed-in person", (tab: number) => ({ ...asha, sessionId: `asha-tab-${tab}` })],
    ["a guest", samInTab],
  ])("limits %s across every tab they open, and nobody else", async (_who, inTab) => {
    const call = meeting();
    const host = { ...asha, email: "ivy@example.test", userId: "ivy@example.test", sessionId: "ivy-tab" };
    const ivyTab = await call.enter(host);
    await call.enter(mo);
    const accepted = [];
    for (let tab = 0; tab < 4; tab += 1) {
      const oneTab = await call.enter(inTab(tab));
      for (let index = 0; index < REPORT_LIMITS.tab.burst; index += 1) {
        if ((await oneTab.report(person(mo))).ok) accepted.push(tab);
      }
    }
    expect(accepted).toHaveLength(10);
    expect(await ivyTab.report(person(mo))).toEqual({ ok: true });
  });
});

describe("a flood of reports", () => {
  const REPORTS_FROM_ONE_ROOM = 20;
  const OTHER_ROOMS = ["bbb-bbbb-bbb", "ccc-cccc-ccc", "ddd-dddd-ddd"];

  const flood = async (
    call: ReturnType<typeof meeting>,
    reporters: SfuAuthPayload[],
    roomId = ROOM,
  ) => {
    let sent = 0;
    for (const reporter of reporters) {
      const tab = await call.enter(reporter, roomId);
      for (let index = 0; index < REPORT_LIMITS.tab.burst; index += 1) {
        if ((await tab.report(person(asha, roomId))).ok) sent += 1;
      }
    }
    return sent;
  };
  const throwawayGuests = (count: number, from = 0, room = ROOM) =>
    Array.from({ length: count }, (_, index) => throwawayGuest(from + index, room));

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 10, 30, 5), toFake: ["Date"] });
  });

  it("stops at the room's limit when one person keeps coming back as a new guest", async () => {
    const call = meeting();
    await call.enter(asha);

    expect(await flood(call, throwawayGuests(6))).toBe(REPORTS_FROM_ONE_ROOM);
    expect(mail.mailed).toHaveLength(REPORTS_FROM_ONE_ROOM);
  });

  it("still sends a signed-in person's report from a room that guests have flooded", async () => {
    const call = meeting();
    const ashaTab = await call.enter(asha);
    await call.enter(sam);
    await flood(call, throwawayGuests(6));

    expect(await ashaTab.report(person(sam))).toEqual({ ok: true });
  });

  it("tells a guest in a flooded room how long to wait, and sends their report after that", async () => {
    const call = meeting();
    await call.enter(asha);
    const moTab = await call.enter(mo);
    await flood(call, throwawayGuests(6));

    const refusal = await moTab.report(person(asha));
    expect(refusal).toEqual({
      error: "Too many reports",
      retryAfterMs: expect.closeTo(60_000, -4) as number,
    });
    vi.setSystemTime(Date.now() + (refusal.retryAfterMs as number));
    expect(await moTab.report(person(asha))).toEqual({ ok: true });
  });

  it("tells the same wait to a guest who keeps trying, because a refusal uses up nothing", async () => {
    const call = meeting();
    await call.enter(asha);
    const moTab = await call.enter(mo);
    await flood(call, throwawayGuests(6));

    for (let attempt = 0; attempt < 2 * REPORT_LIMITS.tab.burst; attempt += 1) {
      expect(await moTab.report(person(asha))).toEqual({
        error: "Too many reports",
        retryAfterMs: expect.closeTo(60_000, -4) as number,
      });
    }
  });

  it("limits a room where many accounts report", async () => {
    const call = meeting();
    await call.enter(asha);
    const accounts = ["ben", "cy", "dee", "eli", "fay"].map(account);

    expect(await flood(call, accounts)).toBe(REPORTS_FROM_ONE_ROOM);
  });

  it("leaves another room alone until the whole server has had enough, and then still hears a signed-in person", async () => {
    const call = meeting();
    await call.enter(asha);
    for (const room of OTHER_ROOMS) await call.enter(asha, room);
    const [second, third, last] = OTHER_ROOMS as [string, string, string];

    expect(await flood(call, throwawayGuests(5), ROOM)).toBe(REPORTS_FROM_ONE_ROOM);
    expect(await flood(call, throwawayGuests(5, 10, second), second)).toBe(REPORTS_FROM_ONE_ROOM);
    expect(await flood(call, throwawayGuests(5, 20, third), third)).toBe(REPORTS_FROM_ONE_ROOM);
    expect(mail.mailed).toHaveLength(3 * REPORTS_FROM_ONE_ROOM);

    const guestTab = await call.enter(throwawayGuest(30, last), last);
    expect(await guestTab.report(person(asha, last))).toEqual({
      error: "Too many reports",
      retryAfterMs: expect.closeTo(25_000, -4) as number,
    });
    const ivyTab = await call.enter(account("ivy"), last);
    expect(await ivyTab.report(person(asha, last))).toEqual({ ok: true });
  });
});

describe("when the mail does not go out", () => {
  it.each([
    ["the mail service refuses it", () => mail.answerWith("refuse")],
    ["the mail service answers without taking it", () => mail.answerWith("answer-without-accepting")],
    [
      "the mail service never answers",
      () => {
        mail.answerWith("never-answer");
        vi.stubEnv("SCHEDULING_EMAIL_TIMEOUT_MS", "50");
      },
    ],
    ["no mail service is set up", () => vi.stubEnv("SCHEDULING_EMAIL_WORKER_URL", "")],
  ])("answers with an error when %s", async (_why, breakMail) => {
    vi.stubEnv("CLOUDFLARE_EMAIL_WORKER_URL", "");
    const call = meeting();
    const ashaTab = await call.enter(asha);
    await call.enter(sam);
    breakMail();
    expect(await ashaTab.report(person(sam))).toEqual({ error: "The report was not sent" });
  });

  it("sends reports while booking emails are switched off", async () => {
    vi.stubEnv("SCHEDULING_EMAIL_ENABLED", "off");
    const call = meeting();
    const ashaTab = await call.enter(asha);
    await call.enter(sam);
    expect(await ashaTab.report(person(sam))).toEqual({ ok: true });
  });
});

describe("the report email", () => {
  it("names each person by the account the SFU knows, not by the seat ID the meeting sees", async () => {
    const seated = (seat: string, userKey: string, displayName: string) => ({
      userId: `${seat}#tab`,
      userKey,
      displayName,
    });
    const reported = seated(`person_${"a".repeat(32)}`, "asha@example.test", "Asha");
    const reporter = seated(`person_${"b".repeat(32)}`, "ben@example.test", "Ben");
    const built = await buildReportEmailMessage({
      submittedAt: 0,
      roomCode: "abc-defg-hij",
      tenant: "conclave",
      reason: "spam",
      details: "",
      reporter,
      subject: {
        kind: "message",
        message: { id: "m1", sentAt: 0, text: "hi", attachment: null, author: reported, recipient: reporter },
      },
    });
    for (const body of [built.text, built.html]) {
      expect(body).toContain("Asha (asha@example.test), account");
      expect(body).toContain("Ben (ben@example.test), account");
      expect(body).toContain("Ben (ben@example.test), account, as a direct message");
      expect(body).not.toContain("person_");
    }
  });

  it("goes to REPORT_EMAIL_ADDRESS, or to the public contact address when that is not an address", () => {
    vi.stubEnv("REPORT_EMAIL_ADDRESS", " safety@example.test ");
    expect(reportEmailAddress()).toBe("safety@example.test");
    vi.stubEnv("REPORT_EMAIL_ADDRESS", "not an address");
    expect(reportEmailAddress()).toBe("conclave@acmvit.in");
  });

  it("fits the mail worker's limits with the longest message and details", async () => {
    const call = meeting();
    await call.enter(asha);
    const long = '"'.repeat(20_000);
    call.room().recordChatMessage({
      id: "answer",
      userId: "conclave-assistant",
      displayName: "Conclave",
      content: long,
      timestamp: 0,
    });
    const recorded = call.room().messageForReport("answer", asha.userId)!;
    const built = await buildReportEmailMessage({
      submittedAt: 0,
      roomCode: "abc-defg-hij",
      tenant: "conclave",
      reason: "other",
      details: '"'.repeat(1000),
      reporter: call.room().personAtSeat(seatOf(asha))!,
      subject: { kind: "message", message: recorded },
    });
    expect(built.html.length).toBeLessThanOrEqual(30_000);
    expect(built.text.length).toBeLessThanOrEqual(12_000);
    expect(built.text).toContain("Conclave (conclave-assistant), Conclave AI");
    expect(built.text).toContain('"" [cut short]');
  });
});
