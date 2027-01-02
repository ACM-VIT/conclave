import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import { createTranscriptRelayRegistry } from "../server/transcript/relayRegistry.js";
import { closeRecordedCalls, letIn, person, sit, startSfu, type Seat, type Sfu } from "./support/recordedCall.js";
import { account, speak, watchAs, webinar } from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

const ROOM = "abc-mnop-xyz";
const VP8 = {
  codecs: [{ mimeType: "video/VP8", payloadType: 96, clockRate: 90000, parameters: {} }],
  encodings: [{ ssrc: 1111 }],
};

const seatKey = (pass: string, tab: string) => `guest-gp_${pass}.${tab}`;
const seatId = (pass: string, tab: string) => `${seatKey(pass, tab)}#${tab}`;

const guest = (sfu: Sfu, name: string, pass: string, tab: string, guestWas: object[] = []) =>
  sit(sfu, person(name), {
    roomId: ROOM,
    sessionId: tab,
    claims: { userId: seatKey(pass, tab), guestProof: `proof-of-${pass}`, guestRoom: ROOM, guestWas },
  });

const callOfTwo = async () => {
  const sfu = await startSfu();
  const amara = await sit(sfu, person("Amara", "amara@example.test"), { roomId: ROOM, sessionId: "amara", opens: true });
  await amara.join();
  const omar = await guest(sfu, "Omar", "omar", "tab-1");
  await letIn(amara, omar, (userId) => amara.ask("admitUser", { userId }));
  return { sfu, amara, omar };
};

const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    await vi.advanceTimersByTimeAsync(Math.min(250, left));
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const dies = (seat: Seat) => seat.socket.io.engine.close();

const goesSilent = async (sfu: Sfu, seat: Seat) => {
  const engine = seat.socket.io.engine as unknown as { _sendPacket: (...packet: unknown[]) => void };
  const send = engine._sendPacket;
  const unsent: unknown[][] = [];
  engine._sendPacket = (...packet) => void unsent.push(packet);
  const { conn } = sfu.io.sockets.sockets.get(seat.socket.id!)!;
  await new Promise<void>((resolve) => {
    conn.on("packetCreate", ({ type }: { type: string }) => type === "ping" && resolve());
  });
  return () => {
    engine._sendPacket = send;
    for (const packet of unsent) send.apply(engine, packet);
  };
};

const shareScreen = async (seat: Seat) => {
  await seat.ask("createProducerTransport");
  return (await seat.ask("produce", { kind: "video", rtpParameters: VP8, appData: { type: "screen" } })).producerId;
};

const roomOf = (sfu: Sfu) => sfu.state.rooms.get(`conclave:${ROOM}`)!;

const sendsMedia = (sfu: Sfu, userId: string) => {
  let bytesReceived = 0;
  let step = 1_000;
  roomOf(sfu).getClient(userId)!.producerTransport!.getStats = async () =>
    [{ type: "transport", bytesReceived: (bytesReceived += step) }] as never;
  return (arrives: boolean) => void (step = arrives ? 1_000 : 0);
};

const told = (seat: Seat, ...names: string[]) =>
  seat.events.filter(({ event }) => names.includes(event)).map(({ event, payload }) => [event, payload.userId, payload.state].filter(Boolean));

const headcount = async (sfu: Sfu) => {
  const answer = await fetch(`${sfu.url}/rooms/${ROOM}`, { headers: { "x-sfu-secret": config.sfuSecret } });
  return ((await answer.json()) as { room: { userCount: number } }).room.userCount;
};

const { pingIntervalMs, pingTimeoutMs } = config.socket;

beforeEach(() => {
  Object.assign(config.socket, { pingIntervalMs: 30, pingTimeoutMs: 600_000 });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
});

afterEach(async () => {
  vi.useRealTimers();
  Object.assign(config.socket, { pingIntervalMs, pingTimeoutMs });
  await closeRecordedCalls();
});

describe("somebody whose connection drops", () => {
  it("is not announced when back within three seconds, and is announced away and back after that", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    dies(omar);
    await pass(3_000);
    const reloaded = await guest(sfu, "Omar", "omar", "tab-1");
    await reloaded.join();
    await pass(6_000);
    expect(told(amara, "participantConnectionState", "userLeft")).toEqual([]);
    expect(await headcount(sfu)).toBe(2);

    dies(reloaded);
    await pass(4_500);
    expect(told(amara, "participantConnectionState")).toEqual([
      ["participantConnectionState", seatId("omar", "tab-1"), "reconnecting"],
    ]);
    expect(await headcount(sfu)).toBe(1);

    const noor = await sit(sfu, person("Noor", "amara@example.test"), { roomId: ROOM, sessionId: "noor" });
    await noor.join();
    await noor.heard("participantConnectionState", ({ userId, state }) =>
      userId === seatId("omar", "tab-1") && String(state) === "reconnecting");

    await (await guest(sfu, "Omar", "omar", "tab-1")).join();
    await amara.heard("participantConnectionState", ({ state }) => String(state) === "reconnected");
    expect(told(amara, "userLeft")).toEqual([]);
  });

  it("is announced away when the machine dies without a word, and leaves two minutes after it was last heard", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    await goesSilent(sfu, omar);
    await pass(4_500);
    expect(told(amara, "participantConnectionState", "userLeft")).toEqual([
      ["participantConnectionState", seatId("omar", "tab-1"), "reconnecting"],
    ]);
    await pass(60_000);
    dies(omar);
    await pass(54_000);
    expect(told(amara, "userLeft")).toEqual([]);
    await pass(2_000);
    expect((await amara.heard("userLeft")).userId).toBe(seatId("omar", "tab-1"));
  });

  it("keeps presenting for fifteen seconds, then the screen is free for somebody else", async () => {
    const { amara, omar } = await callOfTwo();
    const producerId = await shareScreen(omar);
    dies(omar);
    await pass(14_000);
    expect(told(amara, "producerClosed")).toEqual([]);
    await pass(1_500);
    await amara.heard("producerClosed", (sent) => sent.producerId === producerId);
    expect(await shareScreen(amara)).toBeTruthy();
  });

  it("is neither announced nor stops presenting while their media still arrives", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    await shareScreen(omar);
    sendsMedia(sfu, seatId("omar", "tab-1"));
    await goesSilent(sfu, omar);
    await pass(40_000);
    expect(told(amara, "participantConnectionState", "producerClosed")).toEqual([]);
  });

  it("is back, and goes on presenting, as soon as their media is heard again before their signalling", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    await shareScreen(omar);
    const mediaArrives = sendsMedia(sfu, seatId("omar", "tab-1"));
    await goesSilent(sfu, omar);
    mediaArrives(false);
    await pass(8_500);
    mediaArrives(true);
    await pass(30_000);
    expect(told(amara, "participantConnectionState", "producerClosed")).toEqual([
      ["participantConnectionState", seatId("omar", "tab-1"), "reconnecting"],
      ["participantConnectionState", seatId("omar", "tab-1"), "reconnected"],
    ]);
    expect(await headcount(sfu)).toBe(2);
  });

  it("keeps their seat for as long as their media arrives on a closed connection, and two minutes more", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    await shareScreen(omar);
    const mediaArrives = sendsMedia(sfu, seatId("omar", "tab-1"));
    dies(omar);
    await pass(130_000);
    expect(told(amara, "participantConnectionState", "producerClosed", "userLeft")).toEqual([]);
    mediaArrives(false);
    await pass(110_000);
    expect(told(amara, "userLeft")).toEqual([]);
    await pass(15_000);
    expect((await amara.heard("userLeft")).userId).toBe(seatId("omar", "tab-1"));
  });

  it("learns of an ended share by being disconnected, on a stalled connection as on a lost one", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    const producerId = await shareScreen(omar);
    await goesSilent(sfu, omar);
    await pass(14_000);
    expect(omar.socket.connected).toBe(true);
    await pass(2_000);
    await amara.heard("producerClosed", (sent) => sent.producerId === producerId);
    await vi.waitFor(() => expect(omar.socket.connected).toBe(false));
    expect(told(omar, "producerClosed")).toEqual([]);

    const back = await guest(sfu, "Omar", "omar", "tab-1");
    await back.join();
    expect(await shareScreen(back)).toBeTruthy();
    expect(told(amara, "userLeft")).toEqual([]);
  });

  it("does not become host while somebody who is there can", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    const noor = await guest(sfu, "Noor", "noor", "tab-5");
    await letIn(amara, noor, (userId) => amara.ask("admitUser", { userId }));
    dies(omar);
    await pass(5_000);
    const before = noor.events.length;
    amara.leave();
    expect(await noor.heard("hostChanged", undefined, before)).toMatchObject({ hostUserId: seatId("noor", "tab-5") });
  });

  it("is shown away to a webinar's viewers, who learn nothing about each other", async () => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const speaker = await speak(sfu, host, account("Omar"));
    const { seat: viewer } = await watchAs(sfu, slug, account("Vera"));
    const { seat: neighbour } = await watchAs(sfu, slug, account("Nils"));
    dies(speaker.seat);
    dies(neighbour);
    await pass(5_000);
    const { seat: late } = await watchAs(sfu, slug, account("Lena"));
    await late.heard("participantConnectionState");
    for (const seat of [viewer, late]) {
      expect(told(seat, "participantConnectionState")).toEqual([
        ["participantConnectionState", speaker.userId, "reconnecting"],
      ]);
    }
  });
});

describe("coming back in a new tab", () => {
  it("takes the dropped seat of the same guest pass, and not that of a namesake", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    const namesake = await guest(sfu, "Omar", "another", "tab-9");
    await letIn(amara, namesake, (userId) => amara.ask("admitUser", { userId }));
    dies(omar);
    dies(namesake);
    await pass(1_000);

    expect((await (await guest(sfu, "Omar", "omar", "tab-2")).join()).status).toBe("joined");
    await amara.heard("userJoined", ({ userId }) => userId === seatId("omar", "tab-2"));
    expect(told(amara, "userLeft")).toEqual([["userLeft", seatId("omar", "tab-1")]]);
    expect(await amara.heard("userLeft")).toMatchObject({ replacedBy: seatId("omar", "tab-2") });
  });

  it("replaces an old tab that died unnoticed once it stays silent, and the captions go on", async () => {
    const { sfu, amara, omar } = await callOfTwo();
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
      controllerDisplayName: "Omar",
      canReplaceExistingRelay: false,
    });
    await sfu.state.transcriptRelays.start(captions(seatId("omar", "tab-1")));

    await goesSilent(sfu, omar);
    await pass(500);
    await (await guest(sfu, "Omar", "omar", "tab-2")).join();
    await pass(13_000);
    expect(told(amara, "userLeft", "participantConnectionState")).toEqual([
      ["participantConnectionState", seatId("omar", "tab-1"), "reconnecting"],
    ]);
    await pass(3_000);
    expect(await amara.heard("userLeft")).toMatchObject({
      userId: seatId("omar", "tab-1"),
      replacedBy: seatId("omar", "tab-2"),
    });
    expect(closed).not.toHaveBeenCalled();
    expect(await sfu.state.transcriptRelays.start(captions(seatId("omar", "tab-2")))).toMatchObject({ success: true });
    expect(await headcount(sfu)).toBe(2);
  });

  it("leaves a second device alone, also one that stalled just as the other one joined", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    const isBack = await goesSilent(sfu, omar);
    await pass(500);
    await (await guest(sfu, "Omar", "omar", "tab-2")).join();
    await pass(10_000);
    isBack();
    await amara.heard("participantConnectionState", ({ state }) => String(state) === "reconnected");
    await pass(30_000);
    expect(told(amara, "userLeft")).toEqual([]);
    expect(await headcount(sfu)).toBe(3);
  });

  it("does not take a seat through a link between passes that the room could not record", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    const room = roomOf(sfu);
    const plan = room.planGuestLink.bind(room);
    room.planGuestLink = (...seats) => {
      const link = plan(...seats);
      return link && { ...link, recordable: false, staged: null };
    };
    dies(omar);
    await pass(5_000);
    const other = await guest(sfu, "Omar", "other", "tab-2", [
      { userKey: seatKey("omar", "tab-1"), guestProof: "proof-of-omar" },
    ]);
    await letIn(amara, other, (userId) => amara.ask("admitUser", { userId }));
    expect(told(amara, "userLeft")).toEqual([]);
  });

  it.each([
    ["had dropped before", true],
    ["drops unnoticed just before", false],
  ])("as a viewer does not end the same person's place on stage that %s", async (_when, noticed) => {
    const { sfu, host, slug } = await webinar({ publicAccess: true });
    const speaker = await speak(sfu, host, account("Omar"));
    if (noticed) dies(speaker.seat);
    else await goesSilent(sfu, speaker.seat);
    await pass(noticed ? 5_000 : 500);
    expect((await watchAs(sfu, slug, account("Omar", "tab-viewer"))).answer.status).toBe("joined");
    await pass(30_000);
    expect(told(host, "userLeft")).toEqual([]);
  });
});
