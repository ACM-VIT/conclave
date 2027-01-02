import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import { closeRecordedCalls, letIn, person, sit, startSfu, type Seat, type Sfu } from "./support/recordedCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

const ROOM = "abc-mnop-xyz";
const TRACKS = {
  audio: { codecs: [{ mimeType: "audio/opus", payloadType: 111, clockRate: 48_000, channels: 2, parameters: {}, rtcpFeedback: [] }], encodings: [{ ssrc: 1 }], headerExtensions: [], rtcp: {} },
  video: { codecs: [{ mimeType: "video/VP8", payloadType: 96, clockRate: 90_000, parameters: {}, rtcpFeedback: [] }], encodings: [{ ssrc: 2 }], headerExtensions: [], rtcp: {} },
};
const PING_MS = 40;
const pingInterval = config.socket.pingIntervalMs;

beforeEach(() => {
  for (const method of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(async () => {
  config.socket.pingIntervalMs = pingInterval;
  await closeRecordedCalls();
  vi.restoreAllMocks();
});

const publish = (seat: Seat, kind: "audio" | "video", paused = false) =>
  seat.ask("produce", { kind, rtpParameters: TRACKS[kind], appData: { type: "webcam", paused } });

const turnOffs = (seat: Seat) =>
  seat.events
    .filter(({ event, payload }) => /^participant(Muted|CameraOff)$/.test(event) && payload.userId.endsWith(`#tab-${seat.person.name}`))
    .map(({ event }) => event);

const holdTransports = (sfu: Sfu) => {
  const room = sfu.state.rooms.get(`conclave:${ROOM}`)!;
  const open = room.createWebRtcTransport.bind(room);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const asked = vi.spyOn(room, "createWebRtcTransport").mockImplementation(async (...request) => {
    await held;
    return open(...request);
  });
  return { asked: () => vi.waitFor(() => expect(asked).toHaveBeenCalled()), release };
};

const startCall = async () => {
  const sfu = await startSfu();
  const arrive = async (who: string): Promise<Seat> => {
    const seat = await sit(sfu, person(who, `${who}@example.test`), { roomId: ROOM, sessionId: `tab-${who}` });
    return { ...seat, join: () => seat.ask("joinRoom", { roomId: ROOM, sessionId: `tab-${who}`, transports: { producer: true } }) };
  };
  const host = await sit(sfu, person("Ada", "ada@example.test"), { roomId: ROOM, sessionId: "tab-ada", opens: true });
  await host.join();
  const member = await arrive("Ben");
  await letIn(host, member, (userId) => host.ask("admitUser", { userId }));
  await member.ask("createProducerTransport");
  const producers = { audio: (await publish(member, "audio")).producerId, video: (await publish(member, "video")).producerId };
  const memberId = (await host.heard("newProducer", ({ producerId }) => producerId === producers.audio) as unknown as { producerUserId: string }).producerUserId;
  const comeBack = async () => {
    const seat = await arrive("Ben");
    expect((await seat.join()).status).toBe("joined");
    return { seat, toldOff: turnOffs(seat) };
  };
  return { sfu, host, member, memberId, producers, arrive, comeBack };
};

const holdPongs = (seat: Seat) => {
  const engine = seat.socket.io.engine as unknown as { _sendPacket: (type: string, ...rest: unknown[]) => void };
  const send = engine._sendPacket.bind(engine);
  const held: Array<() => void> = [];
  engine._sendPacket = (type, ...rest) => {
    if (type === "pong") held.push(() => send(type, ...rest));
    else send(type, ...rest);
  };
  return () =>
    vi.waitFor(() => {
      const answer = held.shift();
      if (!answer) throw new Error("The server has not pinged yet");
      return answer;
    });
};

type Call = Awaited<ReturnType<typeof startCall>>;

const goOffline: Array<[string, (member: Seat) => void]> = [
  ["whose connection the server has lost", (member) => member.socket.io.engine.close()],
  ["whose dead connection the server still counts", () => {}],
];

describe("a person the host turned off while they were away", () => {
  describe.each(goOffline)("%s", (_, drop) => {
    it.each<[string, (call: Call) => Promise<unknown>, string[]]>([
      ["mutes everyone", ({ host }) => host.ask("muteAll"), ["participantMuted"]],
      ["mutes that person", ({ host, memberId }) => host.ask("admin:muteUserAudio", { userId: memberId }), ["participantMuted"]],
      ["closes that microphone", ({ host, producers }) => host.ask("closeRemoteProducer", { producerId: producers.audio }), ["participantMuted"]],
      ["stops everyone's video", ({ host }) => host.ask("closeAllVideo"), ["participantCameraOff"]],
    ])("comes back off when the host %s", async (_how, turnOff, expected) => {
      const call = await startCall();
      drop(call.member);
      await turnOff(call);

      expect((await call.comeBack()).toldOff).toEqual(expected);
    });
  });

  it("is told again when the first way back broke before they published", async () => {
    const call = await startCall();
    call.member.socket.io.engine.close();
    await call.host.ask("muteAll");
    await call.comeBack();
    expect((await call.comeBack()).toldOff).toEqual(["participantMuted"]);
  });

  it("is told again when a microphone they sent before the mute opened after it", async () => {
    const call = await startCall();
    const seat = call.sfu.state.rooms.get(`conclave:${ROOM}`)!.getClient(call.memberId)!;
    const transport = seat.producerTransport!;
    const open = transport.produce.bind(transport);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const asked = vi.spyOn(transport, "produce").mockImplementation(async (options) => {
      await held;
      return open(options);
    });
    const before = seat.getProducer("audio", "webcam")?.id;
    void publish(call.member, "audio");
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await call.host.ask("muteAll");
    release();
    await vi.waitFor(() => expect([undefined, before]).not.toContain(seat.getProducer("audio", "webcam")?.id));

    call.member.socket.io.engine.close();
    expect((await call.comeBack()).toldOff).toEqual(["participantMuted"]);
  });

  it.each([
    ["is told again when only an older ping was answered after the mute", ["muteAll"], ["participantMuted"]],
    ["is told only what came after the last ping they answered", ["muteAll", "closeAllVideo"], ["participantCameraOff"]],
  ])("%s", async (_, presses, expected) => {
    config.socket.pingIntervalMs = PING_MS;
    const call = await startCall();
    const pinged = holdPongs(call.member);
    let answerPing = await pinged();
    for (const press of presses) {
      await call.host.ask(press);
      answerPing();
      answerPing = await pinged();
    }

    call.member.socket.io.engine.close();
    expect((await call.comeBack()).toldOff).toEqual(expected);
  });

  it("is told again when the line broke while the server was opening the way back", async () => {
    const call = await startCall();
    call.member.socket.io.engine.close();
    await call.host.ask("muteAll");
    const transports = holdTransports(call.sfu);
    const returning = await call.arrive("Ben");
    returning.socket.emit("joinRoom", { roomId: ROOM, sessionId: "tab-Ben", transports: { producer: true } });
    await transports.asked();
    const line = returning.socket.id!;
    returning.socket.io.engine.close();
    await vi.waitFor(() => expect(call.sfu.io.sockets.sockets.has(line)).toBe(false));
    transports.release();

    expect((await call.comeBack()).toldOff).toEqual(["participantMuted"]);
  });
});

describe("a person who is still joining when the host mutes everyone", () => {
  it.each<[string, (call: Call) => Promise<{ seat: Seat; joined: Promise<unknown> }>]>([
    ["for the first time", async ({ host, arrive }) => {
      const seat = await arrive("Cleo");
      return { seat, joined: letIn(host, seat, (userId) => host.ask("admitUser", { userId })) };
    }],
    ["again", async ({ member, arrive }) => {
      member.socket.io.engine.close();
      const seat = await arrive("Ben");
      return { seat, joined: seat.join() };
    }],
  ])("%s is told before the join is answered", async (_, startJoining) => {
    const call = await startCall();
    const transports = holdTransports(call.sfu);
    const { seat, joined } = await startJoining(call);
    await transports.asked();
    await call.host.ask("muteAll");
    transports.release();
    await joined;

    expect(turnOffs(seat)).toEqual(["participantMuted"]);
  });

  it("is told when nothing of theirs is published yet", async () => {
    const { host, arrive } = await startCall();
    const seat = await arrive("Cleo");
    await letIn(host, seat, (userId) => host.ask("admitUser", { userId }));
    await host.ask("muteAll");

    await vi.waitFor(() => expect(turnOffs(seat)).toEqual(["participantMuted"]));
  });
});
