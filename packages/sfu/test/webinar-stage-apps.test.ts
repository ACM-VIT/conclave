import { afterEach, expect, it, vi } from "vitest";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { closeRecordedCalls, sit, type Seat } from "./support/recordedCall.js";
import { account, moveToAudience, ROOM, speak, watch, WATCHING, watchAs, webinar } from "./support/webinarCall.js";

vi.mock("../utilities/createWorkers.js", async (original) => ({
  ...(await original<object>()),
  getWorkerWebRtcServer: () => ({}),
}));

const CONTROLS = "http://vnc.example.test/session?password=pick-me";
vi.mock("../server/browserServiceClient.js", () => ({
  usesKitesurf: () => false,
  getBrowserServiceCapabilities: async () => ({ audio: false, video: false, provider: "chromium" }),
  describeBrowserServiceError: String,
  callBrowserService: async () => ({
    success: true,
    session: { noVncUrl: CONTROLS, currentUrl: "https://example.org/plan", provider: "chromium" },
  }),
}));

afterEach(closeRecordedCalls);

const APP = "whiteboard";
const open = (seat: Seat) =>
  seat.tell("apps:yjs:sync", { appId: APP, syncMessage: Y.encodeStateVector(new Y.Doc()), canRetry: true });
const point = (seat: Seat) => {
  const cursor = new Awareness(new Y.Doc());
  cursor.setLocalState({ user: { name: seat.person.name } });
  seat.socket.emit("apps:awareness", {
    appId: APP,
    awarenessUpdate: encodeAwarenessUpdate(cursor, [cursor.clientID]),
    clientId: cursor.clientID,
  });
  cursor.destroy();
};
const cursorNews = (seat: Seat) => seat.events.filter(({ event }) => event === "apps:awareness").length;

it("keeps the app on stage and everybody's cursors from the viewers", async () => {
  const { sfu, host, slug } = await webinar({ publicAccess: true });
  const lee = await speak(sfu, host, account("Lee"));
  const ben = await watch(sfu, slug, "Ben");
  await host.ask("apps:open", { appId: APP });
  point(lee.seat);
  await vi.waitFor(() => expect(cursorNews(host)).toBe(1));

  expect(await open(ben.seat)).toEqual({ error: "App not active" });
  expect(await open(lee.seat)).toHaveProperty("syncMessage");

  const { who, sessionId } = account("Lee");
  const back = await sit(sfu, who, { roomId: ROOM, sessionId });
  await back.join();
  await vi.waitFor(() => expect(cursorNews(host)).toBe(2));
  point(back);
  await vi.waitFor(() => expect(cursorNews(host)).toBe(3));
  await host.ask("kickUser", { userId: lee.userId });
  await vi.waitFor(() => expect(cursorNews(host)).toBe(4));
  point(host);
  await host.ask("apps:close");
  await vi.waitFor(() => expect(cursorNews(host)).toBe(5));
  await ben.seat.tell("apps:getState");
  expect(cursorNews(ben.seat)).toBe(0);
});

it("shows viewers that a page is shared, and not where to control it", async () => {
  const { sfu, host, slug } = await webinar({ publicAccess: true });
  const lee = await speak(sfu, host, account("Lee"));
  const ben = await watch(sfu, slug, "Ben");

  await host.ask("browser:launch", { url: "https://example.org/plan" });
  await host.ask("browser:navigate", { url: "https://example.org/plan?page=2" });

  expect(await lee.seat.heard("browser:state")).toMatchObject({ active: true, noVncUrl: CONTROLS });
  expect(await lee.seat.tell("browser:getState")).toMatchObject({ active: true, noVncUrl: CONTROLS });
  expect(await ben.seat.tell("browser:getState")).toMatchObject({ active: true, provider: "chromium" });
  expect(ben.seat.events.filter(({ event }) => event === "browser:state")).toHaveLength(2);
  const received = ben.seat.person.received.map(({ text }) => text).join();
  expect(received).not.toContain("vnc.example.test");
  expect(received).not.toContain("example.org/plan");
});

it("sends a player who was moved to the audience no more private views of the game", async () => {
  const { sfu, host, slug } = await webinar({ publicAccess: true });
  const ben = await speak(sfu, host, account("Ben"));
  await host.ask("game:start", { gameId: "wordle" });
  await ben.seat.heard("game:view");
  await moveToAudience(host, ben);
  const { seat, answer } = await watchAs(sfu, slug, account("Ben"));
  expect(answer).toMatchObject(WATCHING);
  const room = sfu.state.rooms.get(`conclave:${ROOM}`)!;
  expect(room.gameSession?.hasPlayer(ben.userId)).toBe(true);
  expect(room.getClient(ben.userId)?.isWebinarAttendee).toBe(true);

  const before = host.events.length;
  await host.ask("game:move", { gameId: "wordle", type: "start" });
  await host.heard("game:view", undefined, before);
  await seat.ask("game:getState");
  expect(seat.events.filter(({ event }) => event === "game:view")).toEqual([]);
});
