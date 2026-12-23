import { publicUserKey } from "@conclave/meeting-core/meeting-identity.server";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/sfu/join/route";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }));
vi.mock("@/lib/sfu-user-auth", () => ({ lookupScheduledWebinarByRoomId: vi.fn() }));
vi.mock("@/lib/guest-pass", () => import("../src/lib/guest-pass"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/lib/sfu-super-admin", () => import("../src/lib/sfu-super-admin"));
vi.mock("@/lib/sfu-url", () => import("../src/lib/sfu-url"));
vi.mock("@/lib/sfu-routing-policy", () => import("../src/lib/sfu-routing-policy"));
vi.mock("@/app/lib/site-version", () => import("../src/app/lib/site-version"));

beforeEach(() => {
  getSession.mockResolvedValue(null);
  vi.stubEnv("SFU_SECRET", "super-admin-test-secret");
  vi.stubEnv("SFU_DEBUG_SECRET", "0");
  vi.stubEnv("SFU_URL", "http://localhost:3031");
  vi.stubEnv("SFU_URLS", "http://localhost:3031");
  vi.stubEnv("SFU_ADMIN_ALLOWLIST_EMAILS", "admin@example.com");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    local: true,
    owner: { instanceUrl: "http://localhost:3031" },
    draining: false,
  })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const join = async (user: { email: string }) => {
  const response = await POST(new Request("http://localhost/api/sfu/join", {
    method: "POST",
    body: JSON.stringify({ roomId: "room", sessionId: "session", user, isAdmin: true }),
  }));
  expect(response.status).toBe(200);
  const result = await response.json() as { token: string };
  return jwt.verify(result.token, "super-admin-test-secret");
};

describe("join token super admin authorization", () => {
  it("bounds routing and placement response bodies when an upstream stalls after headers", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options: RequestInit) => ({
      ok: true,
      status: 200,
      json: () => new Promise((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(options.signal!.reason), { once: true })),
    })));
    const started = performance.now();
    const response = await POST(new Request("http://localhost/api/sfu/join", {
      method: "POST",
      body: JSON.stringify({ roomId: "room", sessionId: "session" }),
    }));
    expect(response.status).toBe(503);
    expect(performance.now() - started).toBeLessThan(4500);
  });
  it("grants super admin and host privileges to an authenticated allowlisted email", async () => {
    getSession.mockResolvedValue({ user: { id: "admin", email: " ADMIN@example.com ", name: "Admin" } });
    expect(await join({ email: "guest@example.com" })).toMatchObject({
      isSuperAdmin: true, isForcedHost: true, isHost: true, isAdmin: true,
    });
  });

  it("does not trust an unauthenticated body email or admin request", async () => {
    expect(await join({ email: "admin@example.com" })).toMatchObject({
      isSuperAdmin: false, isForcedHost: false, isHost: false, isAdmin: false,
    });
  });

  it("mints the protected claim for the dashboard email fallback", async () => {
    vi.stubEnv("SFU_ADMIN_ALLOWLIST_EMAILS", "");
    vi.stubEnv("SFU_ADMIN_ALLOWED_EMAILS", "");
    vi.stubEnv("SFU_DASHBOARD_ALLOWLIST_EMAILS", "admin@example.com");
    getSession.mockResolvedValue({ user: { id: "admin", email: "admin@example.com", name: "Admin" } });
    expect(await join({ email: "guest@example.com" })).toMatchObject({
      isSuperAdmin: true, isForcedHost: true, isHost: true, isAdmin: true,
    });
  });

  it("uses the authenticated session over a forged allowlisted body email", async () => {
    getSession.mockResolvedValue({ user: { id: "guest", email: "guest@example.com", name: "Guest" } });
    expect(await join({ email: "admin@example.com" })).toMatchObject({
      isSuperAdmin: false, isForcedHost: false, isHost: false, isAdmin: false,
    });
  });
});

const userIdIn = async (body: { roomId: string; joinMode?: string }) => {
  const response = await POST(new Request("http://localhost/api/sfu/join", {
    method: "POST",
    body: JSON.stringify({ sessionId: "session", ...body }),
  }));
  expect(response.status).toBe(200);
  const { token } = await response.json() as { token: string };
  return (jwt.verify(token, "super-admin-test-secret") as { userId: string }).userId;
};

describe("join token identity", () => {
  it("never signs an unauthenticated body identity", async () => {
    const claims = await join({ email: "host@victim.example" }) as Record<string, unknown>;
    expect(claims.email).toBeUndefined();
    expect(claims.userId).toBe("guest-session");
  });

  it("ignores a body user id without a session", async () => {
    const response = await POST(new Request("http://localhost/api/sfu/join", {
      method: "POST",
      body: JSON.stringify({ roomId: "room", sessionId: "session", user: { id: "victim-user-id" } }),
    }));
    const { token } = await response.json() as { token: string };
    expect(jwt.verify(token, "super-admin-test-secret")).toMatchObject({ userId: "guest-session" });
  });

  it("uses the session identity over a different body identity", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", email: "me@example.com", name: "Me" } });
    expect(await join({ email: "someone-else@example.com" })).toMatchObject({
      email: "me@example.com",
      userId: publicUserKey("super-admin-test-secret", { clientId: "conclave", roomId: "room" }, "me@example.com"),
    });
  });

  it("names a webinar attendee as in the webinar's room, so a move on stage keeps the seat", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", email: "Me@Example.com", name: "Me" } });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json({
      local: true,
      requestedRoomId: url.split("/").at(-1),
      roomId: "sched-0a1b2c3d",
      owner: { instanceUrl: "http://localhost:3031" },
      draining: false,
    })));
    const onStage = await userIdIn({ roomId: "sched-0a1b2c3d" });
    expect(await userIdIn({ roomId: "town-hall", joinMode: "webinar_attendee" })).toBe(onStage);
    expect(await userIdIn({ roomId: "another-room" })).not.toBe(onStage);
  });

  it.each(["refuse", "drop"])(
    "names a webinar attendee in the webinar's room when the owner lookups %s and only the placement answers",
    async (failure) => {
      getSession.mockResolvedValue({ user: { id: "u1", email: "me@example.com", name: "Me" } });
      vi.stubGlobal("fetch", vi.fn(async (input: string) => {
        const { pathname } = new URL(input);
        if (pathname.startsWith("/routing/rooms/")) {
          if (failure === "drop") throw new Error("connection lost");
          return Response.json({ error: "Room routing lookup failed" }, { status: 503 });
        }
        if (pathname === "/routing/placements/conclave/town-hall") {
          return Response.json({
            local: true,
            requestedRoomId: "town-hall",
            roomId: "sched-0a1b2c3d",
            assignment: { kind: "placement", instanceId: "a", instanceUrl: "http://localhost:3031" },
          });
        }
        return Response.json({ instanceId: "a", healthy: true });
      }));

      expect(await userIdIn({ roomId: "town-hall", joinMode: "webinar_attendee" })).toBe(
        publicUserKey("super-admin-test-secret", { clientId: "conclave", roomId: "sched-0a1b2c3d" }, "me@example.com"),
      );
    },
  );
});
