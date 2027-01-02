import { afterEach, describe, expect, it, vi } from "vitest";
import { ALREADY_IN_CALL_ERROR, type OwnSeats } from "@conclave/meeting-core/own-seats";
import { config } from "../config/config.js";
import { createTranscriptRelayRegistry } from "../server/transcript/relayRegistry.js";
import { closeRecordedCalls, letIn, person, sit, startSfu, type Seat, type Sfu } from "./support/recordedCall.js";
import { account, loseConnection, speak, watchAs, webinar } from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

const ROOM = "abc-mnop-xyz";
const AMARA = "amara@example.test";
const seatLimit = config.meetingSeatLimit;

const guest = (sfu: Sfu, name: string, pass: string, tab: string) =>
  sit(sfu, person(name), {
    roomId: ROOM,
    sessionId: tab,
    claims: { userId: `guest-gp_${pass}.${tab}`, guestProof: `proof-of-${pass}`, guestRoom: ROOM },
  });

const member = (sfu: Sfu, name: string, email: string, tab: string) =>
  sit(sfu, person(name, email), { roomId: ROOM, sessionId: tab });

const joinWith = (seat: Seat, sessionId: string, ownSeats: OwnSeats, more: object = {}) =>
  seat.tell("joinRoom", { roomId: ROOM, sessionId, ownSeats, ...more });

const roomOf = (sfu: Sfu) => sfu.state.rooms.get(`conclave:${ROOM}`)!;
const seatsIn = (sfu: Sfu) => [...roomOf(sfu).clients.keys()];
const seatIn = (sfu: Sfu, tab: string) => seatsIn(sfu).find((id) => id.endsWith(`#${tab}`))!;

const call = async () => {
  const sfu = await startSfu();
  const amara = await sit(sfu, person("Amara", AMARA), { roomId: ROOM, sessionId: "amara", opens: true });
  await amara.join();
  const omar = await guest(sfu, "Omar", "omar", "tab-1");
  await letIn(amara, omar, (userId) => amara.ask("admitUser", { userId }));
  const ingrid = await member(sfu, "Ingrid", "ingrid@example.test", "ingrid");
  await letIn(amara, ingrid, (userId) => amara.ask("admitUser", { userId }));
  await amara.heard("userJoined", ({ userId }) => userId.endsWith("#ingrid"));
  return { sfu, amara, omar, ingrid };
};

const rosterNews = (seat: Seat, from: number) =>
  seat.events.slice(from).filter(({ event }) => event === "userJoined" || event === "userLeft").map(({ event }) => event);

afterEach(async () => {
  config.meetingSeatLimit = seatLimit;
  await closeRecordedCalls();
});

describe("switching a call to another tab or device", () => {
  it.each([
    ["an account", "ingrid", (sfu: Sfu) => member(sfu, "Ingrid", "ingrid@example.test", "laptop")],
    ["a guest pass", "tab-1", (sfu: Sfu) => guest(sfu, "Omar", "omar", "laptop")],
  ])("moves the healthy seat of %s past the lock, and the old page is told why it ended", async (_who, tab, open) => {
    const { sfu, amara, omar, ingrid } = await call();
    const old = tab === "ingrid" ? ingrid : omar;
    const oldSeat = seatIn(sfu, tab);
    expect((await joinWith(await open(sfu), "laptop", "switch")).status).toBe("joined");

    const newSeat = seatIn(sfu, "laptop");
    expect(await amara.heard("userLeft", ({ userId }) => userId === oldSeat)).toMatchObject({ replacedBy: newSeat });
    expect(await old.heard("seatMoved")).toEqual({ roomId: ROOM });
    await vi.waitFor(() => expect(old.socket.connected).toBe(false));
    expect(seatsIn(sfu)).toHaveLength(3);
    expect(seatsIn(sfu)).not.toContain(oldSeat);
  });

  it("keeps the host the host, and the captions running", async () => {
    const { sfu, amara, ingrid } = await call();
    const closed = vi.fn();
    sfu.state.transcriptRelays = createTranscriptRelayRegistry({
      enabled: true,
      createRelay: ({ controllerUserId }) => ({
        controllerUserId,
        start: async () => {},
        prepareHandoff: async () => true,
        syncProducers: async () => {},
        close: closed,
      }),
    });
    const captions = (controllerUserId: string) => ({
      room: roomOf(sfu),
      workerUrl: "http://worker.test",
      workerToken: "token",
      controllerUserId,
      controllerDisplayName: "Amara",
      canReplaceExistingRelay: false,
    });
    await sfu.state.transcriptRelays.start(captions(seatIn(sfu, "amara")));

    const laptop = await member(sfu, "Amara", AMARA, "laptop");
    expect(await joinWith(laptop, "laptop", "switch")).toMatchObject({ status: "joined", hostUserId: seatIn(sfu, "laptop") });
    await vi.waitFor(() => expect(amara.socket.connected).toBe(false));
    expect(await ingrid.heard("hostChanged")).toMatchObject({ hostUserId: seatIn(sfu, "laptop") });
    await laptop.ask("lockRoom", { locked: true });
    expect(closed).not.toHaveBeenCalled();
    expect(await sfu.state.transcriptRelays.start(captions(seatIn(sfu, "laptop")))).toMatchObject({ success: true });
  });

  it("needs neither a free place nor the invite code a stranger is asked for", async () => {
    const { sfu, amara } = await call();
    await amara.ask("lockRoom", { locked: false });
    roomOf(sfu).setMeetingInviteCode("tea-time");
    config.meetingSeatLimit = 3;
    expect(await joinWith(await member(sfu, "Nils", "nils@example.test", "nils"), "nils", "switch")).toMatchObject({
      error: "Meeting invite code required.",
    });
    expect(
      await joinWith(await member(sfu, "Nils", "nils@example.test", "nils-2"), "nils-2", "switch", {
        meetingInviteCode: "tea-time",
      }),
    ).toMatchObject({ error: "This meeting is full." });
    expect((await joinWith(await guest(sfu, "Omar", "omar", "laptop"), "laptop", "switch")).status).toBe("joined");
  });

  it("leaves the old seat alone when the room refuses the new one", async () => {
    const { sfu, amara, omar } = await call();
    await amara.ask("setNoGuests", { noGuests: true });
    expect(await joinWith(await guest(sfu, "Omar", "omar", "laptop"), "laptop", "switch")).toMatchObject({
      error: "Guests are not allowed in this meeting.",
    });
    expect(omar.socket.connected).toBe(true);
    expect(seatsIn(sfu)).toContain(seatIn(sfu, "tab-1"));
  });

  it("does not bring back somebody a host removed, who has to ask again", async () => {
    const { sfu, amara } = await call();
    await amara.ask("kickUser", { userId: seatIn(sfu, "ingrid") });
    const back = await member(sfu, "Ingrid", "ingrid@example.test", "laptop");
    expect((await joinWith(back, "laptop", "switch")).status).toBe("waiting");
  });

  it("takes nobody else's seat, whatever name is given", async () => {
    const { sfu, amara, omar } = await call();
    const namesake = await guest(sfu, "Omar", "another", "tab-9");
    for (const ownSeats of ["switch", "ask"] as const) {
      expect(await joinWith(namesake, "tab-9", ownSeats)).toMatchObject({ status: "waiting" });
    }
    expect(omar.socket.connected).toBe(true);
    expect(rosterNews(amara, 0).filter((event) => event === "userLeft")).toEqual([]);
  });
});

describe("joining a call one is already in", () => {
  it("is refused when nobody was asked yet, and the room hears nothing of it", async () => {
    const { sfu, amara, omar } = await call();
    roomOf(sfu).setMeetingInviteCode("tea-time");
    const heardBefore = amara.events.length;
    const answer = await joinWith(await guest(sfu, "Omar", "omar", "laptop"), "laptop", "ask");
    expect(answer).toEqual({ error: ALREADY_IN_CALL_ERROR });
    expect(seatsIn(sfu)).toHaveLength(3);
    expect(omar.socket.connected).toBe(true);
    await amara.ask("setNoGuests", { noGuests: false });
    expect(rosterNews(amara, heardBefore)).toEqual([]);
  });

  it("adds a second device when that is asked for", async () => {
    const { sfu, amara, omar } = await call();
    expect((await joinWith(await guest(sfu, "Omar", "omar", "laptop"), "laptop", "beside")).status).toBe("joined");
    await amara.heard("userJoined", ({ userId }) => userId === seatIn(sfu, "laptop"));
    expect(omar.socket.connected).toBe(true);
    expect(seatsIn(sfu)).toHaveLength(4);
  });

  it("takes an absent seat without a question, also where the room asks for a code", async () => {
    const { sfu, amara, omar } = await call();
    await amara.ask("lockRoom", { locked: false });
    roomOf(sfu).setMeetingInviteCode("tea-time");
    const oldSeat = seatIn(sfu, "tab-1");
    await loseConnection(sfu, omar);
    expect((await joinWith(await guest(sfu, "Omar", "omar", "laptop"), "laptop", "ask")).status).toBe("joined");
    expect(await amara.heard("userLeft")).toMatchObject({ userId: oldSeat, replacedBy: seatIn(sfu, "laptop") });
  });

  it("counts a seat on stage only: a viewer never takes one, and watching is not being in the call", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const omar = await speak(sfu, host, account("Omar"));
    const asViewer = account("Omar", "tab-viewer");
    const viewer = await sit(sfu, asViewer.who, { roomId: slug, sessionId: "tab-viewer", watches: true });
    expect(
      await viewer.tell("joinRoom", { roomId: slug, sessionId: "tab-viewer", ownSeats: "switch" }),
    ).toMatchObject({ status: "joined", webinarRole: "attendee" });
    expect(omar.seat.socket.connected).toBe(true);

    await watchAs(sfu, slug, account("Vera"));
    const vera = await sit(sfu, account("Vera").who, { roomId: ROOM, sessionId: "tab-stage" });
    expect(await joinWith(vera, "tab-stage", "ask")).toMatchObject({ status: "waiting" });
  });
});
