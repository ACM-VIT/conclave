import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import { closeRecordedCalls, letIn, person, sit, startSfu, type Seat, type Sfu } from "./support/recordedCall.js";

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

const guest = (sfu: Sfu, name: string, pass: string, tab: string) =>
  sit(sfu, person(name), {
    roomId: ROOM,
    sessionId: tab,
    claims: { userId: seatKey(pass, tab), guestProof: `proof-of-${pass}`, guestRoom: ROOM },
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
  const engine = seat.socket.io.engine as unknown as { _sendPacket: () => void };
  engine._sendPacket = () => {};
  const { conn } = sfu.io.sockets.sockets.get(seat.socket.id!)!;
  await new Promise<void>((resolve) => {
    conn.on("packetCreate", ({ type }: { type: string }) => type === "ping" && resolve());
  });
};

const shareScreen = async (seat: Seat) => {
  await seat.ask("createProducerTransport");
  return (await seat.ask("produce", { kind: "video", rtpParameters: VP8, appData: { type: "screen" } })).producerId;
};

const keepsSendingMedia = (sfu: Sfu, userId: string) => {
  let bytesReceived = 0;
  sfu.state.rooms.get(`conclave:${ROOM}`)!.getClient(userId)!.producerTransport!.getStats = async () =>
    [{ type: "transport", bytesReceived: (bytesReceived += 1_000) }] as never;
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
    await pass(114_000);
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
    keepsSendingMedia(sfu, seatId("omar", "tab-1"));
    await goesSilent(sfu, omar);
    await pass(40_000);
    expect(told(amara, "participantConnectionState", "producerClosed")).toEqual([]);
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

  it("leaves one seat when the old tab died unnoticed, and two when both tabs live", async () => {
    const { sfu, amara, omar } = await callOfTwo();
    await (await guest(sfu, "Omar", "omar", "tab-2")).join();
    await pass(20_000);
    expect(told(amara, "userLeft")).toEqual([]);

    await goesSilent(sfu, omar);
    await pass(500);
    await (await guest(sfu, "Omar", "omar", "tab-3")).join();
    await pass(10_000);
    expect(told(amara, "userLeft", "participantConnectionState")).toEqual([["userLeft", seatId("omar", "tab-1")]]);
    expect(await headcount(sfu)).toBe(3);
  });
});
