import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import { closeRecordedCalls, letIn, person, sit, startSfu, type Seat } from "./support/recordedCall.js";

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

const startCall = async () => {
  const sfu = await startSfu();
  const ben = person("Ben", "ben@example.test");
  const arrive = () => sit(sfu, ben, { roomId: ROOM, sessionId: "tab-ben" });
  const host = await sit(sfu, person("Ada", "ada@example.test"), { roomId: ROOM, sessionId: "tab-ada", opens: true });
  await host.join();
  const member = await arrive();
  await letIn(host, member, (userId) => host.ask("admitUser", { userId }));
  await member.ask("createProducerTransport");
  const producers = { audio: (await publish(member, "audio")).producerId, video: (await publish(member, "video")).producerId };
  const memberId = (await host.heard("newProducer", ({ producerId }) => producerId === producers.audio) as unknown as { producerUserId: string }).producerUserId;
  const comeBack = async () => {
    const seat = await arrive();
    expect((await seat.join()).status).toBe("joined");
    const toldOff = seat.events
      .filter(({ event, payload }) => /^participant(Muted|CameraOff)$/.test(event) && payload.userId === memberId)
      .map(({ event }) => event);
    return { seat, toldOff };
  };
  return { host, member, memberId, producers, comeBack };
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

  it("is told again when the first way back broke before they published, and not once they have", async () => {
    const call = await startCall();
    call.member.socket.io.engine.close();
    await call.host.ask("muteAll");
    await call.comeBack();
    const { seat, toldOff } = await call.comeBack();
    expect(toldOff).toEqual(["participantMuted"]);

    await seat.ask("createProducerTransport");
    await publish(seat, "audio", true);
    await seat.ask("toggleMute", { paused: false });
    seat.socket.io.engine.close();
    expect((await call.comeBack()).toldOff).toEqual([]);
  });

  it.each([
    ["is told again when only an older ping was answered after the mute", ["muteAll"], ["participantMuted"]],
    ["is told only what came after the last ping they answered", ["muteAll", "closeAllVideo"], ["participantCameraOff"]],
  ])("%s", async (_, turnOffs, expected) => {
    config.socket.pingIntervalMs = PING_MS;
    const call = await startCall();
    const pinged = holdPongs(call.member);
    let answerPing = await pinged();
    for (const turnOff of turnOffs) {
      await call.host.ask(turnOff);
      answerPing();
      answerPing = await pinged();
    }

    call.member.socket.io.engine.close();
    expect((await call.comeBack()).toldOff).toEqual(expected);
  });
});
