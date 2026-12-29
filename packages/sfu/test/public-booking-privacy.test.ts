import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startCaseSfu, type CaseSfu } from "./support/caseHarness.js";
import { EMAIL_WORKER_URL, FakeEmail, FakeGoogle, Gates, installFakeFetch } from "./support/fakeServices.js";
import { reads } from "./support/recordedCall.js";

const HOST_EMAIL = "maya.host@example.test";
const CALENDAR_EMAIL = "maya.calendar@example.test";
const FIRST_GUEST = "first.guest@example.test";
const HOST = { "x-user-id": "host-user", "x-user-email": HOST_EMAIL, "x-user-name": HOST_EMAIL };
const DAY_MS = 86_400_000;
const HALF_HOUR = 1_800_000;

let sfu: CaseSfu;
let restoreFetch: () => void;

beforeEach(async () => {
  vi.stubEnv("CONTROL_PLANE_PERSISTENCE", "memory");
  vi.stubEnv("GOOGLE_CLIENT_ID", "client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("SCHEDULING_EMAIL_WORKER_URL", EMAIL_WORKER_URL);
  const gates = new Gates();
  const [google, email] = [new FakeGoogle(gates), new FakeEmail(gates)];
  restoreFetch = installFakeFetch(() => google, () => email);
  sfu = await startCaseSfu("public-booking");
});

afterEach(async () => {
  await sfu.stop();
  restoreFetch();
  vi.unstubAllEnvs();
});

it("shows a visitor of a booking page no address of the host or of another guest", async () => {
  const profile = await sfu.call("GET", "/scheduling/profile", undefined, HOST);
  const { username } = profile.body.profile as { username: string };
  await sfu.call("PUT", "/scheduling/availability/default", {
    timeZone: "UTC",
    windows: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, startMinutes: 0, endMinutes: 24 * 60 })),
    overrides: [],
  }, HOST);
  await sfu.call("PUT", "/scheduling/profile", { timeZone: "UTC" }, HOST);
  await sfu.call("POST", "/scheduling/event-types", {
    title: "Intro", slug: "intro", isActive: true, minimumNoticeMinutes: 0, bookingWindowDays: 60, durationMinutes: 30,
  }, HOST);
  const connected = await sfu.call("POST", "/scheduling/calendar/google", {
    email: CALENDAR_EMAIL, refreshToken: "refresh-1", accessToken: "stale", accessTokenExpiresAt: 1,
  }, HOST);
  expect(connected.status).toBe(200);

  const startAt = Math.ceil((Date.now() + 2 * DAY_MS) / HALF_HOUR) * HALF_HOUR;
  const page = `/scheduling/public/${username}/intro`;
  const bookFor = (attendeeEmail: string, at: number) =>
    sfu.call("POST", `${page}/book`, { startAt: at, attendeeName: "Guest", attendeeEmail });
  const booked = await bookFor(FIRST_GUEST, startAt);
  expect(booked.status).toBe(201);
  const { roomCode } = booked.body.booking as { roomCode: string };

  const shown = [
    await sfu.call("GET", page),
    await sfu.call("GET", `${page}/slots?from=${startAt - DAY_MS}&to=${startAt + DAY_MS}`),
    await bookFor("second.guest@example.test", startAt),
    await bookFor("second.guest@example.test", startAt + DAY_MS),
    await sfu.call("GET", `/scheduled-meetings/public/by-room/${roomCode}`),
    await sfu.call("GET", `/scheduled-meetings/public/v2/by-room/${roomCode}`),
  ];
  expect(shown.map((reply) => reply.status)).toEqual([200, 200, 409, 201, 200, 200]);
  for (const { body } of [booked, ...shown]) {
    const text = JSON.stringify(body);
    expect(reads(text, HOST_EMAIL), text).toBe(false);
    expect(reads(text, CALENDAR_EMAIL), text).toBe(false);
  }
  for (const { body } of shown) expect(reads(JSON.stringify(body), FIRST_GUEST), JSON.stringify(body)).toBe(false);
});
