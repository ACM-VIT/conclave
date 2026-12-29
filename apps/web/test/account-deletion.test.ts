import { afterEach, beforeEach, expect, it, vi } from "vitest";

const development = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/dev-auth", () => ({ isLocalDevAuthRuntimeEnabled: () => development.on }));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/apple-token-revocation", () => import("../src/lib/apple-token-revocation"));
vi.mock("@/lib/sfu-url", () => import("../src/lib/sfu-url"));
vi.mock("@/lib/tts-voice", () => import("../src/lib/tts-voice"));
vi.mock("@/lib/auth", () => import("../src/lib/auth"));
vi.mock("@/lib/sfu-user-auth", () => import("../src/lib/sfu-user-auth"));
vi.mock("@/lib/sfu-admin-auth", () => ({}));
vi.mock("@/lib/voice-upload", () => ({
  readVoiceUpload: async () => {
    const form = new FormData();
    form.set("consent", "true");
    form.set("agreedCompanies", "elevenlabs");
    form.set("durationSeconds", "60");
    return { ok: true, audio: new File(["sample"], "sample.webm"), form };
  },
}));

const origin = "http://localhost:3710";
const forward = vi.fn();
let auth: typeof import("../src/lib/auth").auth;
let cookie = "";
let email = "";
let userId = "";
const signIn = async () => {
  auth = (await import("../src/lib/auth")).auth;
  const signup = await auth.handler(new Request(`${origin}/api/auth/sign-up/email`, {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ name: "Host", email, password: "test-password" }),
  }));
  expect(signup.status).toBe(200);
  userId = (await signup.json()).user.id;
  cookie = signup.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
};
const copyVoice = async (): Promise<string> => {
  const { POST } = await import("../src/app/api/tts/voices/route");
  const response = await POST(new Request(`${origin}/api/tts/voices`, { method: "POST", headers: { origin, cookie } }));
  expect(response.status).toBe(200);
  return (await response.json()).token;
};
const voiceDeletions = () =>
  forward.mock.calls.filter(([url, init]) => String(url).endsWith("/voices/clone") && init.method === "DELETE");
const call = (body: object = {}) => auth.handler(new Request(`${origin}/api/auth/delete-user`, {
  method: "POST",
  headers: { origin, cookie, "content-type": "application/json", "x-user-email": "other@example.test" },
  body: JSON.stringify(body),
}));

beforeEach(async () => {
  development.on = true;
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", "development-test-secret-secret-12345678");
  vi.stubEnv("SFU_SECRET", "fixture");
  vi.stubEnv("SFU_URL", "http://localhost:3731");
  vi.stubEnv("ELEVENLABS_API_KEY", "test");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.redirect === "error") throw new TypeError("Cloudflare Workers refuse redirect: error");
    return forward(url, init);
  });
  forward.mockReset().mockImplementation(async (url) =>
    Response.json(String(url).endsWith("/voices/add") ? { voice_id: "clone" } : { success: true }));
  email = `${crypto.randomUUID()}@example.test`;
  await signIn();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("accepts a two-day-old session and forwards only its own identity to one SFU", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.advanceTimersByTime(2 * 86_400_000);
  const response = await call({ email: "other@example.test", userId: "other" });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true });
  expect(forward).toHaveBeenCalledTimes(1);
  const [url, init] = forward.mock.calls[0];
  expect(url).toBe("http://localhost:3731/account/delete");
  expect(new Headers(init.headers).get("x-user-email")).toBe(email);
  expect(new Headers(init.headers).get("x-sfu-secret")).toBe("fixture");
  expect(response.headers.getSetCookie().some((value) => /session_token=.*Max-Age=0/i.test(value))).toBe(true);
});

it("accepts a session another server created", async () => {
  vi.resetModules();
  auth = (await import("../src/lib/auth")).auth;
  expect((await call()).status).toBe(200);
  expect(new Headers(forward.mock.calls[0][1].headers).get("x-user-email")).toBe(email);
});

it("keeps the sign-in when the SFU cannot finish", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  forward.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const response = await call();
  expect(response.status).toBe(503);
  expect(JSON.stringify(logged.mock.calls)).toContain("Account cleanup failed");
  expect(JSON.stringify(logged.mock.calls)).not.toContain(email);
  expect(response.headers.getSetCookie().some((value) => /session_token=.*Max-Age=0/i.test(value))).toBe(false);
  expect((await call()).status).toBe(200);
});

it.each([
  ["cannot be reached", () => Promise.reject(new TypeError("fetch failed"))],
  ["times out after it may have deleted everything", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
  ["fails", async () => new Response(null, { status: 502 })],
  ["redirects", async () => new Response(null, { status: 302, headers: { location: "https://example.test" } })],
  ["answers with a page", async () => new Response("<html></html>")],
])("asks the next SFU when the first %s", async (_, first) => {
  vi.stubEnv("SFU_URLS", "https://one.example.test,https://two.example.test,https://three.example.test");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  forward.mockImplementationOnce(first);
  expect((await call()).status).toBe(200);
  expect(forward.mock.calls.map(([url, init]) => [url, new Headers(init.headers).get("x-user-email")])).toEqual([
    ["https://one.example.test/account/delete", email],
    ["https://two.example.test/account/delete", email],
  ]);
});

it("does not take a refusal to another SFU", async () => {
  vi.stubEnv("SFU_URLS", "https://one.example.test,https://two.example.test");
  vi.spyOn(console, "error").mockImplementation(() => {});
  forward.mockResolvedValueOnce(Response.json({ error: "Booking is syncing" }, { status: 409 }));
  expect((await call()).status).toBe(503);
  expect(forward).toHaveBeenCalledTimes(1);
});

it("keeps the sign-in when no SFU answers", async () => {
  vi.stubEnv("SFU_URLS", "https://one.example.test,https://two.example.test");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  forward.mockRejectedValue(new TypeError("fetch failed"));
  const response = await call();
  expect(response.status).toBe(503);
  expect(forward).toHaveBeenCalledTimes(2);
  expect(response.headers.getSetCookie().some((value) => /session_token=.*Max-Age=0/i.test(value))).toBe(false);
});

it("rejects unverified email outside development and a missing session", async () => {
  development.on = false;
  expect((await call()).status).toBe(403);
  cookie = "";
  expect((await call({ email })).status).toBe(401);
  expect(forward).not.toHaveBeenCalled();
});

it("deletes the copied voice of this account and leaves another account's", async () => {
  const own = await copyVoice();
  email = `${crypto.randomUUID()}@example.test`;
  await signIn();
  const other = await copyVoice();
  expect(await (await call({ voiceToken: own })).json()).toMatchObject({ voiceDeleted: false });
  expect(voiceDeletions()).toHaveLength(0);
  expect(await (await call({ voiceToken: other })).json()).toMatchObject({ voiceDeleted: true });
  expect(voiceDeletions()).toHaveLength(1);
});

it("still finds the copied voice after signing out and in again on another server", async () => {
  const token = await copyVoice();
  const firstUserId = userId;
  vi.resetModules();
  await signIn();
  expect(userId).not.toBe(firstUserId);
  const { POST } = await import("../src/app/api/tts/voices/delete/route");
  const removed = await POST(new Request(`${origin}/api/tts/voices/delete`, {
    method: "POST", headers: { origin, cookie }, body: JSON.stringify({ token }),
  }));
  expect(removed.status).toBe(200);
  expect(await (await call({ voiceToken: token })).json()).toMatchObject({ voiceDeleted: true });
  expect(voiceDeletions()).toHaveLength(2);
});

it("deletes the account and points to Voice messages when the voice provider refuses", async () => {
  const voiceToken = await copyVoice();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  forward.mockImplementation(async (url) =>
    String(url).endsWith("/voices/clone") ? new Response(null, { status: 500 }) : Response.json({ success: true }));
  const response = await call({ voiceToken });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ voiceDeleted: false, message: expect.stringContaining("Voice messages") });
});
