import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/sfu/join/route";
import { owningSfu } from "./support/owning-sfu";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }));
vi.mock("@/lib/sfu-user-auth", () => ({ lookupScheduledWebinarByRoomId: vi.fn() }));
vi.mock("@/lib/guest-pass", () => import("../src/lib/guest-pass"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/lib/sfu-super-admin", () => import("../src/lib/sfu-super-admin"));
vi.mock("@/lib/sfu-url", () => import("../src/lib/sfu-url"));
vi.mock("@/lib/sfu-routing-policy", () => import("../src/lib/sfu-routing-policy"));
vi.mock("@/app/lib/site-version", () => import("../src/app/lib/site-version"));

const SECRET = "creates-code-test-secret";
const ana = { user: { id: "ana", email: "ana@example.com", name: "Ana" } };

beforeEach(() => {
  getSession.mockResolvedValue(null);
  vi.stubEnv("SFU_SECRET", SECRET);
  vi.stubEnv("SFU_DEBUG_SECRET", "0");
  vi.stubEnv("SFU_URL", "http://localhost:3031");
  vi.stubEnv("SFU_URLS", "http://localhost:3031");
  vi.stubGlobal("fetch", vi.fn(owningSfu()));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const tokenFor = async (body: Record<string, unknown>) => {
  const response = await POST(
    new Request("http://localhost/api/sfu/join", {
      method: "POST",
      body: JSON.stringify({ roomId: "abc-mnop-xyz", sessionId: "session", ...body }),
    }),
  );
  expect(response.status).toBe(200);
  const { token } = (await response.json()) as { token: string };
  return jwt.verify(token, SECRET) as Record<string, unknown>;
};

describe("the claim that a join makes its code", () => {
  it("is signed into the token of a signed-in join from a page creating a new meeting", async () => {
    getSession.mockResolvedValue(ana);
    expect(await tokenFor({ isHost: true, createsMeeting: true })).toMatchObject({
      email: "ana@example.com",
      createsCode: true,
    });
  });

  it.each([
    ["a join that names the claim itself", true, { isHost: true, createsCode: true }],
    ["a host's join from a page that is not creating", true, { isHost: true, allowRoomCreation: true }],
    ["a guest's join from a page creating a new meeting", false, { isHost: true, createsMeeting: true }],
    [
      "a join to a scheduled room",
      true,
      { isHost: true, createsMeeting: true, roomId: "sched-0123abcd" },
    ],
    [
      "a webinar attendee's join",
      true,
      { createsMeeting: true, joinMode: "webinar_attendee" },
    ],
  ])("is never in the token of %s", async (_label, signedIn, body) => {
    if (signedIn) getSession.mockResolvedValue(ana);
    expect((await tokenFor(body)).createsCode).toBeUndefined();
  });
});

describe("room placement for an unassigned code", () => {
  it("returns the reserved SFU, its router's abilities and a signed token", async () => {
    getSession.mockResolvedValue(ana);
    const reservedUrl = "http://localhost:3032";
    vi.stubEnv("SFU_URLS", `http://localhost:3031,${reservedUrl}`);
    const reserve = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      reserve(new URL(url).pathname, init?.method);
      return Response.json({
        roomId: "abc-mnop-xyz",
        registryMode: "redis",
        accepting: true,
        draining: false,
        local: false,
        assignment: { instanceId: "reserved-sfu", instanceUrl: reservedUrl },
        rtpCapabilities: { codecs: [{ mimeType: "audio/opus" }] },
      });
    }));

    const response = await POST(new Request("http://localhost/api/sfu/join", {
      method: "POST",
      body: JSON.stringify({
        clientId: "acme", roomId: "abc-mnop-xyz", sessionId: "session", isHost: true, createsMeeting: true,
      }),
    }));
    expect(new Set(reserve.mock.calls.map((call) => call.join(" ")))).toEqual(
      new Set(["/routing/entries/acme/abc-mnop-xyz POST"]),
    );
    expect(response.status).toBe(200);
    const { token, sfuUrl, rtpCapabilities } = (await response.json()) as {
      token: string; sfuUrl: string; rtpCapabilities: unknown;
    };
    expect(sfuUrl).toBe(reservedUrl);
    expect(rtpCapabilities).toEqual({ codecs: [{ mimeType: "audio/opus" }] });
    expect(jwt.verify(token, SECRET)).toMatchObject({ email: ana.user.email, clientId: "acme", createsCode: true });
  });

  it.each([
    ["next to its usual one when the web app lists it", "https://sfu-direct.example", "https://sfu-direct.example"],
    ["nowhere when the web app lists none", "", undefined],
  ])("offers the server's direct address %s", async (_what, listed, directSfuUrl) => {
    vi.stubEnv("SFU_DIRECT_URLS", listed);
    const entry = await owningSfu()("http://localhost:3031/routing/entries/conclave/abc-mnop-xyz");
    const answer = { ...(await entry.json()), directUrl: "https://sfu-direct.example" };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(answer)));
    const response = await POST(new Request("http://localhost/api/sfu/join", {
      method: "POST",
      body: JSON.stringify({ roomId: "abc-mnop-xyz", sessionId: "session" }),
    }));
    const joined = (await response.json()) as Record<string, unknown>;
    expect(joined.sfuUrl).toBe("http://localhost:3031");
    expect(joined.directSfuUrl).toBe(directSfuUrl);
  });

  it.each([
    ["holds a place for a join", {}, true],
    ["holds none for a page that only gets ready", { prepare: true }, false],
  ])("%s", async (_what, body, reserve) => {
    getSession.mockResolvedValue(ana);
    await tokenFor({ isHost: true, createsMeeting: true, ...body });
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)).reserve)).toEqual([
      reserve,
    ]);
  });

  it.each([404, 405, 501])("does not sign a join token when the SFU answers %s", async (status) => {
    getSession.mockResolvedValue(ana);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status })));

    const response = await POST(new Request("http://localhost/api/sfu/join", {
      method: "POST",
      body: JSON.stringify({ roomId: "abc-mnop-xyz", sessionId: "session", isHost: true, createsMeeting: true }),
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Meeting placement is temporarily unavailable. Try again shortly." });
  });
});
