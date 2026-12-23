import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/dev-auth", () => ({
  isLocalDevAuthRuntimeEnabled: () => true,
  isLocalDevAuthRequest: (request: Request) => new URL(request.url).hostname === "localhost",
}));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/apple-token-revocation", () => import("../src/lib/apple-token-revocation"));
vi.mock("@/lib/sfu-url", () => import("../src/lib/sfu-url"));
vi.mock("@/lib/tts-voice", () => import("../src/lib/tts-voice"));

const origin = "http://localhost:3710";
const forward = vi.fn();
let auth: typeof import("../src/lib/auth").auth;
let cookie = "";
let email = "";
let userId = "";
const call = (body: object = {}, host = origin) => auth.handler(new Request(`${host}/api/auth/delete-user`, {
  method: "POST",
  headers: { origin, cookie, "content-type": "application/json", "x-user-email": "other@example.test" },
  body: JSON.stringify(body),
}));

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", "development-test-secret-secret-12345678");
  vi.stubEnv("SFU_SECRET", "fixture");
  vi.stubEnv("SFU_URL", "http://localhost:3731");
  vi.stubEnv("ELEVENLABS_API_KEY", "test");
  vi.stubGlobal("fetch", forward);
  forward.mockReset().mockImplementation(async () => Response.json({ success: true }));
  auth = (await import("../src/lib/auth")).auth;
  email = `${crypto.randomUUID()}@example.test`;
  const signup = await auth.handler(new Request(`${origin}/api/auth/sign-up/email`, {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ name: "Host", email, password: "test-password" }),
  }));
  expect(signup.status).toBe(200);
  userId = (await signup.json()).user.id;
  cookie = signup.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
});

afterEach(() => {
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

it("keeps the sign-in when the SFU cannot finish", async () => {
  forward.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const response = await call();
  expect(response.status).toBe(503);
  expect(response.headers.getSetCookie().some((value) => /session_token=.*Max-Age=0/i.test(value))).toBe(false);
  expect((await call()).status).toBe(200);
});

it("rejects unverified email outside development and a missing session", async () => {
  expect((await call({}, "http://example.test")).status).toBe(403);
  cookie = "";
  expect((await call({ email })).status).toBe(401);
  expect(forward).not.toHaveBeenCalled();
});

it("deletes only a voice token signed for the current user", async () => {
  const { createVoiceToken } = await import("../src/lib/tts-voice");
  const token = (ownerId: string) => createVoiceToken({ voiceId: "clone", voiceName: "test", ownerId });
  await call({ voiceToken: await token("another-account") });
  expect(forward.mock.calls.some(([url]) => String(url).endsWith("/voices/clone"))).toBe(false);
  const response = await call({ voiceToken: await token(userId) });
  expect(response.status).toBe(200);
  expect(forward.mock.calls.some(([url, init]) => String(url).endsWith("/voices/clone") && init.method === "DELETE")).toBe(true);
});
