import { afterEach, describe, expect, it, vi } from "vitest";
import { closeRecordedCalls, letIn, person, sit, type Seat, type Sfu } from "./support/recordedCall.js";
import { account, loseConnection, ROOM, speak, watch, webinar } from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

afterEach(closeRecordedCalls);

const HISTORY = "chatHistorySnapshot";
const linesIn = (snapshot: unknown) =>
  (snapshot as { messages: Array<{ content: string }> }).messages.map(({ content }) => content);
const historyOf = async (seat: Seat, from = 0) => linesIn(await seat.heard(HISTORY, undefined, from));
const everythingReceived = (seat: Seat) => JSON.stringify(seat.person.received);

const meetingWithAChat = async () => {
  const { sfu, host, slug } = await webinar({ publicAccess: true });
  const ben = await speak(sfu, host, account("Ben"));
  await host.ask("sendChat", { content: "Page 42 is today's homework" });
  await host.ask("sendChat", { content: `/dm ${ben.userId} only for Ben` });
  await ben.seat.heard("chatMessage", ({ isDirect }) => isDirect === true);
  return { sfu, host, slug, ben };
};
const guestAtTheDoor = (sfu: Sfu) => sit(sfu, person("Vik"), { roomId: ROOM, sessionId: "tab-vik" });
const returningSeat = (sfu: Sfu) => sit(sfu, account("Ben").who, { roomId: ROOM, sessionId: "tab-Ben" });

describe("what was already said in the chat", () => {
  it("is read by a guest who comes in later, and not while they wait at the door", async () => {
    const { sfu, host } = await meetingWithAChat();
    const vik = await guestAtTheDoor(sfu);
    let readWhileWaiting = "";

    await letIn(host, vik, async (userId) => {
      readWhileWaiting = everythingReceived(vik);
      await host.ask("admitUser", { userId });
    });

    expect(await historyOf(vik)).toEqual(["Hello", "Page 42 is today's homework"]);
    expect(readWhileWaiting).not.toContain("homework");
  });

  it("reaches someone who was away for a moment, with what was written meanwhile", async () => {
    const { sfu, host, ben } = await meetingWithAChat();
    await loseConnection(sfu, ben.seat);
    await host.ask("sendChat", { content: "Meet at gate 5" });

    const back = await returningSeat(sfu);
    expect((await back.join()).status).toBe("joined");

    expect(await historyOf(back)).toEqual(["Hello", "Page 42 is today's homework", "Meet at gate 5"]);
  });

  it("never repeats a private message, to its sender, its reader or anyone else", async () => {
    const { sfu, host, ben } = await meetingWithAChat();
    await loseConnection(sfu, ben.seat);
    const back = await returningSeat(sfu);
    await back.join();
    const vik = await guestAtTheDoor(sfu);
    await letIn(host, vik, (userId) => host.ask("admitUser", { userId }));
    const hostAgain = await sit(sfu, person("Ada", "ada.quill@example.test"), { roomId: ROOM, sessionId: "tab-ada", opens: true });
    await hostAgain.join();

    for (const seat of [back, vik, hostAgain]) {
      expect(await historyOf(seat)).toHaveLength(2);
      expect(everythingReceived(seat)).not.toContain("only for Ben");
    }
  });

  it("tells only the sender which of their messages arrived", async () => {
    const { sfu, host, ben } = await meetingWithAChat();
    await ben.seat.ask("sendChat", { content: "On my way", sendId: "ben-1" });
    await loseConnection(sfu, ben.seat);
    const back = await returningSeat(sfu);
    await back.join();
    const vik = await guestAtTheDoor(sfu);
    await letIn(host, vik, (userId) => host.ask("admitUser", { userId }));

    expect(await back.heard(HISTORY)).toMatchObject({
      messages: [{}, {}, { content: "On my way", sendId: "ben-1" }],
    });
    expect(await historyOf(vik)).toContain("On my way");
    expect(everythingReceived(vik) + everythingReceived(host)).not.toContain("ben-1");
  });

  it("holds a message once when its sender tries again after a lost receipt", async () => {
    const { host, ben } = await meetingWithAChat();
    const send = (content: string, sendId: string) => ben.seat.ask("sendChat", { content, sendId });

    const before = host.events.length;
    const receipt = await send("ok", "ben-1");
    expect(await send("ok", "ben-1")).toMatchObject(receipt);
    await send("ok", "ben-2");
    await send("bye", "ben-3");

    await host.heard("chatMessage", ({ content }) => content === "bye");
    const heard = host.events.slice(before).filter(({ event }) => event === "chatMessage").map(({ payload }) => payload.content);
    expect(heard).toEqual(["ok", "ok", "bye"]);
  });

  it("stays away from a webinar viewer", async () => {
    const { sfu, slug } = await meetingWithAChat();

    const { seat, answer } = await watch(sfu, slug, "Eve");

    expect(answer.status).toBe("joined");
    await seat.heard("apps:state");
    expect(everythingReceived(seat)).not.toContain("homework");
  });
});
