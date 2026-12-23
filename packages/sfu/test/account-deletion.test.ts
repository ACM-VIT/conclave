import { putCreateTask } from "../server/controlPlane/calendarTaskCommands.js";
import { done } from "../server/controlPlane/model.js";
import { createServer } from "node:http";
import { drainAccountCleanup } from "../server/accountCleanup.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import { createMemoryBackend, createMemoryData, runOnMemory } from "../server/controlPlane/backends/memory.js";
import { createMeeting } from "../server/controlPlane/meetingCommands.js";
import { connectHostCalendar, createHostEventType, ensureHostProfile } from "../server/controlPlane/schedulingCommands.js";
import { controlPlaneStore } from "../server/controlPlane/store.js";
import { createWebinar } from "../server/controlPlane/webinarCommands.js";
import { createSfuApp } from "../server/http/createApp.js";
import { createSfuState } from "../server/state.js";
import { Logger } from "../utilities/loggers.js";
import { createMemoryRoomRecoveryStore, createRoomRecoveryLedger } from "../server/roomRecoveryLedger.js";

const owner = "owner@example.test";
const other = "other@example.test";
const clientId = "conclave";
const data = createMemoryData();
let failWrite = false;
const backend = createMemoryBackend(data);
const store = controlPlaneStore({
  ...backend,
  commit: async (command, now) => runOnMemory(data, command, now, () => {
    if (failWrite) throw new Error("Disk full");
  }),
});
const state = createSfuState({ controlPlane: store });
const server = createServer(createSfuApp({ state, config, getIo: () => null }));
const localFetch = globalThis.fetch;
const mail = vi.fn<typeof fetch>();
const settle = () => drainAccountCleanup(state).catch(() => undefined);
const remove = async (secret = config.sfuSecret, email = owner, body = {}) => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server unavailable");
  return localFetch(`http://127.0.0.1:${address.port}/account/delete`, {
    method: "POST",
    headers: { "x-sfu-secret": secret, "x-user-email": email, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
};

const records = () => store.read((view) => ({
  profiles: view.all("profile").map(({ value }) => value.email).sort(),
  events: view.all("eventType").map(({ value }) => value.userId).sort(),
  meetings: view.all("meeting").map(({ value }) => value.hostEmail).sort(),
  webinars: view.all("webinar").map(({ value }) => value.hostEmail).sort(),
}));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  Object.assign(data, createMemoryData());
  failWrite = false;
  state.roomRecovery = createRoomRecoveryLedger(createMemoryRoomRecoveryStore());
  vi.stubEnv("SCHEDULING_EMAIL_WORKER_URL", "http://localhost/mail");
  vi.stubEnv("SCHEDULING_EMAIL_WORKER_SECRET", "test");
  mail.mockReset().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", mail);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  for (const email of [owner, other]) {
    const userId = email.split("@")[0];
    const profile = await store.commit(ensureHostProfile({ clientId, userId, email, name: userId, timeZone: "UTC" }, { syncIdentity: true }));
    if (!profile.ok) throw new Error(profile.message);
    const event = await store.commit(createHostEventType(profile.value.id, { title: "Office hours", isActive: true }));
    if (!event.ok) throw new Error(event.message);
    const schedule = { title: "Office hours", scheduledStartAt: Date.now() + 86_400_000, scheduledEndAt: Date.now() + 90_000_000 };
    const options = { clientId, createdBy: userId, defaultHostEmail: email, defaultHostUserId: userId };
    const meeting = await store.commit(createMeeting({
      ...schedule, source: "booking_link", eventTypeId: event.value.id, attendeeEmail: "guest@example.test", attendeeName: "Guest",
    }, options));
    if (!meeting.ok) throw new Error(meeting.message);
    const webinar = await store.commit(createWebinar(schedule, options));
    if (!webinar.ok) throw new Error(webinar.message);
    await state.roomRecovery.fence({ channelId: email, incarnationId: userId, takesOverRecordOf: null }, 1, email);
  }
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("requires server authentication and ignores a supplied identity", async () => {
  const before = await records();
  expect((await remove("wrong")).status).toBe(401);
  expect((await remove(config.sfuSecret, "", { email: owner })).status).toBe(400);
  expect(await records()).toEqual(before);
  expect((await remove(config.sfuSecret, owner, { email: other, userId: "other" })).status).toBe(200);
  expect(await records()).toEqual({ profiles: [other], events: ["other"], meetings: [other], webinars: [other] });
});

it("forgets only this owner, notifies the guest once and permits a repeat", async () => {
  expect((await remove()).status).toBe(200);
  expect((await remove()).status).toBe(200);
  expect(await records()).toEqual({ profiles: [other], events: ["other"], meetings: [other], webinars: [other] });
  expect((await state.roomRecovery.recall(owner)).owner?.email).toBeNull();
  expect((await state.roomRecovery.recall(other)).owner?.email).toBe(other);
  await settle();
  await settle();
  expect(mail).toHaveBeenCalledTimes(1);
  const sent: unknown = JSON.parse(String(mail.mock.calls[0][1]?.body));
  expect(sent).toMatchObject({
    messages: [{ to: { email: "guest@example.test" }, subject: "Your Conclave booking was cancelled" }],
  });
});

it("cancels the bookings a guest made and tells each host", async () => {
  expect((await remove(config.sfuSecret, "guest@example.test")).status).toBe(200);
  await settle();
  expect(await records()).toMatchObject({ profiles: [other, owner], events: ["other", "owner"], meetings: [], webinars: [other, owner] });
  const told = mail.mock.calls.map(([, init]) => {
    const sent = JSON.parse(String(init?.body)) as { messages: { to: { email: string } }[] };
    return sent.messages[0].to.email;
  }).sort();
  expect(told).toEqual([other, owner]);
  const { meeting, deletionTask } = data.records;
  expect(JSON.stringify([...meeting.values(), ...deletionTask.values()])).not.toContain("guest@example.test");
});

it("rolls back a failed store write before sending mail or changing the ledger", async () => {
  const before = await records();
  failWrite = true;
  expect((await remove()).status).toBe(503);
  expect(await records()).toEqual(before);
  expect((await state.roomRecovery.recall(owner)).owner?.email).toBe(owner);
  expect(mail).not.toHaveBeenCalled();
  failWrite = false;
  expect((await remove()).status).toBe(200);
});

it("finishes without waiting for the other person's notice, and retries it later", async () => {
  mail.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect((await remove()).status).toBe(200);
  await settle();
  expect(mail).toHaveBeenCalledTimes(1);
  await settle();
  expect(mail).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 60_000);
  await settle();
  expect(mail).toHaveBeenCalledTimes(2);
  expect(data.records.deletionTask.size).toBe(0);
});

it("gives up on an outside service within a day and keeps nothing of the account", async () => {
  const profile = await store.read((view) => view.all("profile").find(({ value }) => value.email === owner)?.value);
  if (!profile) throw new Error("Missing profile");
  await store.commit(connectHostCalendar(profile.id, { refreshToken: "private-token" }));
  mail.mockImplementation(async () => new Response("{}", { status: 503 }));
  expect((await remove()).status).toBe(200);
  expect(data.records.deletionTask.size).toBe(2);
  const end = Date.now() + 86_400_000;
  while (Date.now() < end) {
    await settle();
    vi.setSystemTime(Date.now() + 600_000);
  }
  expect(data.records.deletionTask.size).toBe(0);
});

it("keeps retrying the meeting code records and does not report success before they are gone", async () => {
  const forget = vi.spyOn(state.roomRecovery, "forgetOwner").mockRejectedValue(new Error("Disk full"));
  expect((await remove()).status).toBe(503);
  vi.setSystemTime(Date.now() + 86_400_000);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await settle();
    vi.setSystemTime(Date.now() + 86_400_000);
  }
  expect(data.records.deletionTask.size).toBeGreaterThan(0);
  forget.mockRestore();
  expect((await remove()).status).toBe(200);
  expect((await state.roomRecovery.recall(owner)).owner?.email).toBeNull();
});

it("keeps only encrypted credentials for a failed revocation and retries the original grant", async () => {
  const profile = await store.read((view) => view.all("profile").find(({ value }) => value.email === owner)?.value);
  if (!profile) throw new Error("Missing profile");
  await store.commit(connectHostCalendar(profile.id, { refreshToken: "private-token" }));
  const revoke = "https://oauth2.googleapis.com/revoke";
  let attempts = 0;
  mail.mockImplementation(async (url, options) => {
    if (url !== revoke) return Response.json({ ok: true });
    expect(new URLSearchParams(String(options?.body)).get("token")).toBe("private-token");
    attempts++;
    return new Response(null, { status: attempts === 1 ? 503 : 200 });
  });
  expect((await remove()).status).toBe(200);
  await settle();
  expect(data.records.calendar.size).toBe(0);
  expect(JSON.stringify([...data.records.deletionTask.values()])).not.toContain("private-token");
  vi.setSystemTime(Date.now() + 60_000);
  await settle();
  expect(attempts).toBe(2);
  expect(data.records.deletionTask.size).toBe(0);
});

const cancelEvents = async (eventIds: string[]) => {
  const profile = await store.read((view) => view.all("profile").find(({ value }) => value.email === owner)?.value);
  if (!profile) throw new Error("Missing profile");
  await store.commit(connectHostCalendar(profile.id, {
    accessToken: "access-token", accessTokenExpiresAt: Date.now() + 172_800_000, refreshToken: "private-token",
  }));
  expect((await remove()).status).toBe(200);
  await store.commit((tx) => {
    const task = tx.all("deletionTask").find(({ value }) => value.action.kind === "calendar")?.value;
    if (task?.action.kind !== "calendar") throw new Error("Missing calendar cleanup");
    tx.put("deletionTask", { ...task, action: { ...task.action, events: eventIds.map((id) => ({ id, awaitingCreate: false })) } });
    return done(null);
  });
};

it("ends Google access even when an event can never be deleted", async () => {
  await cancelEvents(["stuck", "good"]);
  const deleted: string[] = [];
  let revoked = 0;
  mail.mockImplementation(async (url, options) => {
    if (options?.method === "DELETE") {
      if (String(url).includes("/stuck?")) return new Response("{}", { status: 503 });
      deleted.push(String(url));
      return new Response(null, { status: 204 });
    }
    if (url === "https://oauth2.googleapis.com/revoke") revoked++;
    return Response.json({ ok: true });
  });
  await settle();
  expect(deleted).toHaveLength(1);
  expect(revoked).toBe(0);
  const end = Date.now() + 86_400_000;
  while (Date.now() < end) {
    await settle();
    vi.setSystemTime(Date.now() + 600_000);
  }
  expect(deleted).toHaveLength(1);
  expect(revoked).toBe(1);
  expect(data.records.deletionTask.size).toBe(0);
});

it("keeps its hold on a slow calendar cleanup so that no other worker repeats it", async () => {
  const eventIds = Array.from({ length: 12 }, (_, index) => `event-${index}`);
  await cancelEvents(eventIds);
  let deletes = 0;
  let revoked = 0;
  mail.mockImplementation(async (url, options) => {
    if (options?.method === "DELETE") {
      deletes++;
      vi.setSystemTime(Date.now() + 14_000);
      if (deletes <= eventIds.length) await settle();
      return new Response(null, { status: 204 });
    }
    if (url === "https://oauth2.googleapis.com/revoke") revoked++;
    return Response.json({ ok: true });
  });
  await settle();
  expect(deletes).toBe(eventIds.length);
  expect(revoked).toBe(1);
  expect(data.records.deletionTask.size).toBe(0);
});

it("waits for a timed out booking insert that lands late before it ends Google access", async () => {
  const profile = await store.read((view) => view.all("profile").find(({ value }) => value.email === owner)?.value);
  if (!profile) throw new Error("Missing profile");
  await store.commit(connectHostCalendar(profile.id, {
    accessToken: "access-token", accessTokenExpiresAt: Date.now() + 172_800_000, refreshToken: "private-token",
  }));
  await store.commit((tx) => {
    const meeting = tx.all("meeting").find(({ value }) => value.hostEmail === owner)?.value;
    const calendar = tx.get("calendar", profile.id)?.value;
    if (!meeting || !calendar) throw new Error("Missing booking");
    putCreateTask(tx, { meeting, profileId: profile.id, grantId: calendar.grantId,
      appOrigin: "http://localhost", timeZone: "UTC", claimedForMs: 60_000 });
    return done(null);
  });
  vi.setSystemTime(Date.now() + 61_000);
  let landed = false;
  const calls: string[] = [];
  mail.mockImplementation(async (url, options) => {
    if (options?.method === "DELETE") {
      calls.push(landed ? "deleted" : "missing");
      return new Response(null, { status: landed ? 204 : 404 });
    }
    if (url === "https://oauth2.googleapis.com/revoke") calls.push("revoked");
    return Response.json({ ok: true });
  });
  expect((await remove()).status).toBe(200);
  await settle();
  expect(calls).toEqual(["missing"]);
  landed = true;
  vi.setSystemTime(Date.now() + 60_000);
  await settle();
  expect(calls).toEqual(["missing", "deleted", "revoked"]);
  expect(data.records.deletionTask.size).toBe(0);
});

it("does not revoke a calendar while a booking insert can still land", async () => {
  const profile = await store.read((view) => view.all("profile").find(({ value }) => value.email === owner)?.value);
  if (!profile) throw new Error("Missing profile");
  await store.commit(connectHostCalendar(profile.id, { refreshToken: "private-token" }));
  await store.commit((tx) => {
    const meeting = tx.all("meeting").find(({ value }) => value.hostEmail === owner)?.value;
    const calendar = tx.get("calendar", profile.id)?.value;
    if (!meeting || !calendar) throw new Error("Missing booking");
    putCreateTask(tx, { meeting, profileId: profile.id, grantId: calendar.grantId,
      appOrigin: "http://localhost", timeZone: "UTC", claimedForMs: 60_000 });
    return done(null);
  });
  const before = await records();
  expect((await remove()).status).toBe(409);
  expect(await records()).toEqual(before);
  expect(mail).not.toHaveBeenCalled();
});

it.each([
  ["a web page", "<html>Bad Request</html>", 1],
  ["a revoked token", JSON.stringify({ error: "invalid_token" }), 0],
])("reads a refused Google revocation that answers with %s", async (_, body, tasksLeft) => {
  const warned = vi.spyOn(Logger, "warn").mockImplementation(() => {});
  const profile = await store.read((view) => view.all("profile").find(({ value }) => value.email === owner)!.value);
  const connected = await store.commit(connectHostCalendar(profile.id, { refreshToken: "private-token" }));
  expect(connected.ok).toBe(true);
  mail.mockImplementation(async (url) =>
    url === "https://oauth2.googleapis.com/revoke" ? new Response(body, { status: 400 }) : Response.json({ ok: true }));
  expect((await remove()).status).toBe(200);
  await settle();
  expect(data.records.deletionTask.size).toBe(tasksLeft);
  const reasons = warned.mock.calls.map(([, reason]) => (reason as Error).message);
  expect(reasons).toEqual(tasksLeft ? ["Google Calendar revocation failed"] : []);
});

it("leaves Google access in place while another tenant's calendar uses the same Google account", async () => {
  const revoked: string[] = [];
  mail.mockImplementation(async (url, options) => {
    if (url === "https://oauth2.googleapis.com/revoke") revoked.push(String(new URLSearchParams(String(options?.body)).get("token")));
    return Response.json({ ok: true });
  });
  const connect = async (tenant: string) => {
    const profile = await store.commit(ensureHostProfile(
      { clientId: tenant, userId: "owner", email: owner, name: "Owner", timeZone: "UTC" }, { syncIdentity: true },
    ));
    if (!profile.ok) throw new Error(profile.message);
    expect((await store.commit(connectHostCalendar(profile.value.id, { email: owner, refreshToken: `${tenant}-token` }))).ok).toBe(true);
    return profile.value.id;
  };
  await connect(clientId);
  const elsewhere = await connect("acme");
  expect((await remove()).status).toBe(200);
  await settle();
  expect(revoked).toEqual([]);
  expect(data.records.deletionTask.size).toBe(0);
  expect(await store.read((view) => view.all("calendar").map(({ value }) => value.profileId))).toEqual([elsewhere]);
});
