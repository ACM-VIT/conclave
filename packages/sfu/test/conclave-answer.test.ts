import { afterEach, describe, expect, it, vi } from "vitest";
import { closeRecordedCalls, letIn, person, sit, startSfu, type Seat } from "./support/recordedCall.js";
import { signedAnswer } from "./support/signedAnswer.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

const ROOM = "abc-mnop-xyz";

afterEach(closeRecordedCalls);

const meet = async () => {
  const sfu = await startSfu();
  const host = await sit(sfu, person("Ada", "ada@example.test"), { roomId: ROOM, sessionId: "tab-ada", opens: true });
  await host.join();
  const member = await sit(sfu, person("Ben", "ben@example.test"), { roomId: ROOM, sessionId: "tab-ben" });
  await letIn(host, member, (userId) => host.ask("admitUser", { userId }));
  return { host, member };
};

const answerFor = async (seat: Seat, more: Record<string, unknown> = {}) => {
  const { message } = await seat.ask("sendChat", { content: "@Conclave wrap up the meeting" });
  return signedAnswer({
    id: "answer-1",
    roomId: ROOM,
    channelId: `conclave:${ROOM}`,
    requesterUserId: message.userId,
    questionMessageId: message.id,
    content: "We covered the launch",
    done: true,
    timestamp: Date.now(),
    expiresAt: Date.now() + 60_000,
    ...more,
  });
};

describe("the last part of an answer", () => {
  it("is confirmed once the room has it", async () => {
    const { host, member } = await meet();
    expect(await host.tell("conclaveAnswer", await answerFor(host))).toEqual({ success: true });
    expect(await member.heard("conclaveMessage")).toMatchObject({ content: "We covered the launch", done: true });
  });

  it.each([
    ["has a wrong signature", async ({ host }: Awaited<ReturnType<typeof meet>>) => ({
      seat: host,
      packet: { ...(await answerFor(host)), content: "Something else" },
    })],
    ["came too late", async ({ host }) => ({
      seat: host,
      packet: await answerFor(host, { expiresAt: Date.now() - 1 }),
    })],
    ["is not readable", async ({ host }) => ({ seat: host, packet: {} })],
    ["comes from someone who may not write in the chat", async ({ host, member }) => {
      const packet = await answerFor(member);
      await host.ask("lockChat", { locked: true });
      return { seat: member, packet };
    }],
  ] as [string, (meeting: Awaited<ReturnType<typeof meet>>) => Promise<{ seat: Seat; packet: object }>][])(
    "is not confirmed when it %s",
    async (_why, prepare) => {
      const meeting = await meet();
      const { seat, packet } = await prepare(meeting);
      expect(await seat.tell("conclaveAnswer", packet)).toEqual({ success: false });
      expect([...meeting.host.events, ...meeting.member.events].map(({ event }) => event)).not.toContain(
        "conclaveMessage",
      );
    },
  );

  it("is not confirmed when the person sent too much", async () => {
    const { host } = await meet();
    const packet = await answerFor(host);
    const answers = await Promise.all(Array.from({ length: 31 }, () => host.tell("conclaveAnswer", packet)));
    expect(answers.at(-1)).toEqual({ success: false });
  });

  it("can still be sent without asking for a confirmation", async () => {
    const { host, member } = await meet();
    host.socket.emit("conclaveAnswer", await answerFor(host));
    expect(await member.heard("conclaveMessage")).toMatchObject({ done: true });
  });
});
