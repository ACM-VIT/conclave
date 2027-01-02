import { afterEach, expect, it, vi } from "vitest";
import { closeRecordedCalls, sit, type Seat } from "./support/recordedCall.js";
import { account, ROOM, speak, watch, webinar } from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

afterEach(closeRecordedCalls);

const bytesOf = (seat: Seat) => seat.person.received.map(({ text }) => text).join("\n");

it("sends viewers none of the stage's chat but what is read aloud, until they are on stage", async () => {
  const { sfu, host, slug } = await webinar({ publicAccess: true });
  const lee = await speak(sfu, host, account("Lee"));
  const ben = await watch(sfu, slug, "Ben");

  const { message } = await host.ask("sendChat", { content: "The budget is a secret" });
  await lee.seat.ask("chat:react", { messageId: message.id, emoji: "👍" });
  await host.heard("chat:reactionChanged");
  const spoken = await host.ask("sendChat", {
    content: "/tts Welcome everyone",
    replyTo: { id: message.id, userId: message.userId, displayName: "Ada", content: "The budget is a secret" },
  });

  expect(await ben.seat.heard("chatMessage")).toMatchObject({
    id: spoken.message.id,
    displayName: "Ada",
    content: "/tts Welcome everyone",
  });
  expect(ben.seat.events.filter(({ event }) => /chat(Message|:reaction)/.test(event))).toHaveLength(1);
  expect(bytesOf(ben.seat)).not.toContain("The budget is a secret");
  expect(await lee.seat.heard("chatMessage")).toMatchObject({ replyTo: { id: message.id } });

  const [viewer] = [...sfu.state.rooms.get(`conclave:${ROOM}`)!.clients.values()].filter((seat) => seat.isWebinarAttendee);
  await host.ask("webinar:promoteAttendee", { userId: viewer.id });
  await ben.seat.heard("webinar:promoted");
  ben.seat.leave();
  const { who, sessionId } = account("Ben");
  const onStage = await sit(sfu, who, { roomId: ROOM, sessionId });
  await onStage.join();
  await host.ask("sendChat", { content: "Hello Ben" });
  expect(await onStage.heard("chatMessage")).toMatchObject({ content: "Hello Ben" });
});

it("is not heard in a room somebody named after the stage", async () => {
  const { sfu, host } = await webinar({ publicAccess: true });
  const { who, sessionId } = account("Eve");
  const eve = await sit(sfu, who, { roomId: `${ROOM}#stage`, sessionId, opens: true });
  await eve.join();

  await host.ask("sendChat", { content: "The budget is a secret" });
  await eve.ask("sendChat", { content: "Anyone here?" });

  expect(bytesOf(eve)).not.toContain("The budget is a secret");
});
