import { betterAuth } from "better-auth";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { decode } from "jsonwebtoken";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const development = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/dev-auth", () => ({
  isLocalDevAuthRuntimeEnabled: () => development.on,
  isLocalDevAuthRequest: () => development.on,
}));
vi.mock("@/lib/auth", () => import("../src/lib/auth"));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/apple-token-revocation", () => import("../src/lib/apple-token-revocation"));
vi.mock("@/lib/sfu-url", () => import("../src/lib/sfu-url"));
vi.mock("@/lib/tts-voice", () => import("../src/lib/tts-voice"));
vi.mock("@/lib/sfu-user-auth", () => import("../src/lib/sfu-user-auth"));
vi.mock("@/lib/sfu-admin-auth", () => import("../src/lib/sfu-admin-auth"));
vi.mock("@/lib/sfu-super-admin", () => import("../src/lib/sfu-super-admin"));
vi.mock("@/lib/sfu-client-id", () => import("../src/lib/sfu-client-id"));
vi.mock("@/lib/sfu-routing-policy", () => import("../src/lib/sfu-routing-policy"));
vi.mock("@/lib/guest-pass", () => import("../src/lib/guest-pass"));
vi.mock("@/lib/scheduling", () => import("../src/lib/scheduling"));
vi.mock("@/lib/scheduled-meetings", () => import("../src/lib/scheduled-meetings"));
vi.mock("@/app/lib/utils", () => import("../src/app/lib/utils"));
vi.mock("@/lib/meeting-links", () => import("../src/lib/meeting-links"));
vi.mock("@/app/lib/site-version", () => import("../src/app/lib/site-version"));

const origin = "http://localhost:3710";
const sfu = "http://localhost:3731";
const victim = "victim@example.test";
const key = await generateKeyPair("RS256");
const jwk = { ...await exportJWK(key.publicKey), kid: "fixture", alg: "RS256" };

type Provider = "google" | "apple" | "roblox" | "vercel";
type Profile = { sub: string; email?: string; email_verified?: boolean };

const issuers = {
  google: { iss: "https://accounts.google.com", aud: "google-web" },
  apple: { iss: "https://appleid.apple.com", aud: "com.acmvit.conclave" },
};
let userinfo: Profile = { sub: "" };
const sent: { url: string; method: string; headers: Headers }[] = [];
let auth: typeof import("../src/lib/auth").auth;
type Handler = { handler: (request: Request) => Promise<Response> };

const beforeThisRule = (): Handler => betterAuth({
  baseURL: origin,
  session: { cookieCache: { enabled: true, strategy: "jwe", refreshCache: true, maxAge: 86_400 } },
  advanced: { useSecureCookies: false },
  socialProviders: {
    google: { clientId: "google-web", clientSecret: "secret" },
    apple: { clientId: "apple-web", clientSecret: "secret", appBundleIdentifier: issuers.apple.aud },
    vercel: { clientId: "vercel", clientSecret: "secret" },
  },
});

beforeEach(async () => {
  development.on = false;
  sent.length = 0;
  for (const [name, value] of Object.entries({
    BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "development-test-secret-secret-12345678",
    SFU_SECRET: "fixture", SFU_URL: sfu, SFU_DEBUG_SECRET: "0", ELEVENLABS_API_KEY: "test",
    GOOGLE_CLIENT_ID: "google-web", GOOGLE_CLIENT_SECRET: "secret",
    APPLE_CLIENT_ID: "apple-web", APPLE_CLIENT_SECRET: "secret",
    ROBLOX_CLIENT_ID: "roblox", ROBLOX_CLIENT_SECRET: "secret",
    VERCEL_CLIENT_ID: "vercel", VERCEL_CLIENT_SECRET: "secret",
    SFU_ADMIN_ALLOWLIST_EMAILS: victim, SFU_ADMIN_ALLOWLIST_DOMAINS: "staff.test",
  })) vi.stubEnv(name, value);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    sent.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers) });
    if (/\/(certs|auth\/keys)$/.test(url)) return Response.json({ keys: [jwk] });
    if (/oauth\/(v1\/)?token$/.test(url)) return Response.json({ access_token: "access", token_type: "Bearer" });
    if (/oauth\/(v1\/)?userinfo$/.test(url)) return Response.json(userinfo);
    if (url.includes("/routing/entries/")) return Response.json({
      roomId: "room", registryMode: "local", accepting: true, draining: false, local: true,
      assignment: { instanceId: "sfu", instanceUrl: sfu }, rtpCapabilities: null,
    });
    return Response.json({ success: true });
  });
  vi.resetModules();
  auth = (await import("../src/lib/auth")).auth;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const cookiesOf = (...responses: Response[]) => {
  const jar = new Map(responses.flatMap((response) => response.headers.getSetCookie()).map((line) => {
    const pair = line.split(";")[0];
    return [pair.slice(0, pair.indexOf("=")), pair];
  }));
  return [...jar.values()].join("; ");
};

const post = (path: string, body: object, cookie = "", server: Handler = auth) => server.handler(new Request(`${origin}/api/auth/${path}`, {
  method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body),
}));

const signIn = async (provider: Provider, profile: Profile, server: Handler = auth): Promise<string> => {
  if (provider === "google" || provider === "apple") {
    const token = await new SignJWT(profile).setProtectedHeader({ kid: "fixture", alg: "RS256" })
      .setIssuedAt().setExpirationTime("5m").setIssuer(issuers[provider].iss)
      .setAudience(issuers[provider].aud).sign(key.privateKey);
    const response = await post("sign-in/social", { provider, disableRedirect: true, idToken: { token } }, "", server);
    expect(response.status).toBe(200);
    return cookiesOf(response);
  }
  userinfo = profile;
  const started = await post("sign-in/social", { provider, callbackURL: "/" }, "", server);
  const state = new URL((await started.json()).url).searchParams.get("state");
  const returned = await server.handler(new Request(`${origin}/api/auth/callback/${provider}?code=code&state=${state}`, {
    headers: { cookie: cookiesOf(started) },
  }));
  expect(returned.headers.get("location")).toBe("/");
  return cookiesOf(returned);
};

const request = (path: string, cookie: string, body?: object) => new Request(`${origin}${path}`, {
  method: body ? "POST" : "GET", headers: { origin, cookie }, body: body ? JSON.stringify(body) : undefined,
});

const joinAs = async (cookie: string) => {
  const { POST } = await import("../src/app/api/sfu/join/route");
  const response = await POST(request("/api/sfu/join", cookie, { roomId: "room", sessionId: "tab", createsMeeting: true, isHost: true }));
  expect(response.status).toBe(200);
  return decode((await response.json()).token) as Record<string, unknown>;
};

const actsAs = async (cookie: string) => {
  const admin = await import("../src/app/api/sfu/admin/auth/route");
  const scheduling = await import("../src/app/api/scheduling/[...path]/route");
  const join = await joinAs(cookie);
  sent.length = 0;
  await scheduling.GET(request("/api/scheduling/me", cookie), { params: Promise.resolve({ path: ["me"] }) });
  const forwarded = sent.find(({ url }) => url.includes("/scheduling/me"))?.headers;
  return {
    admin: (await admin.GET(request("/api/sfu/admin/auth", cookie))).status === 200,
    schedulingAdmin: forwarded?.get("x-user-is-admin") === "1",
    superAdmin: join.isSuperAdmin,
    ownsCode: join.createsCode === true,
    call: join.email,
    scheduling: forwarded?.get("x-user-email"),
  };
};

const erased = async (cookie: string) => {
  sent.length = 0;
  const response = await post("delete-user", {}, cookie);
  return { status: response.status, email: sent.find(({ url }) => url.endsWith("/account/delete"))?.headers.get("x-user-email") };
};

it.each<Provider>(["google", "apple", "vercel"])("lets a verified %s address act as itself everywhere", async (provider) => {
  const cookie = await signIn(provider, { sub: "owner", email: victim, email_verified: true });
  expect(await actsAs(cookie)).toEqual({
    admin: true, schedulingAdmin: true, superAdmin: true, ownsCode: true, call: victim, scheduling: victim,
  });
  expect(await erased(cookie)).toEqual({ status: 200, email: victim });
});

it.each<Provider>(["google", "apple", "vercel"])("never lets an unverified %s address act as that address", async (provider) => {
  const own = `attacker@${provider}.placeholder.invalid`;
  const cookie = await signIn(provider, { sub: "attacker", email: victim, email_verified: false });
  expect(await actsAs(cookie)).toEqual({
    admin: false, schedulingAdmin: false, superAdmin: false, ownsCode: true, call: own, scheduling: own,
  });
  expect(await erased(cookie)).toEqual({ status: 200, email: own });
});

it.each<Provider>(["google", "apple", "vercel"])("holds a %s session from before this rule to it too", async (provider) => {
  const own = `attacker@${provider}.placeholder.invalid`;
  const old = beforeThisRule();
  const attacker = await signIn(provider, { sub: "attacker", email: victim, email_verified: false }, old);
  expect(await actsAs(attacker)).toMatchObject({ admin: false, schedulingAdmin: false, superAdmin: false, call: own, scheduling: own });
  expect(await erased(attacker)).toEqual({ status: 200, email: own });
  const owner = await signIn(provider, { sub: "owner", email: "owner@example.test", email_verified: true }, old);
  expect(await actsAs(owner)).toMatchObject({ call: "owner@example.test", scheduling: "owner@example.test" });
});

it("does not let an unverified sign-in lock the address's owner out", async () => {
  await signIn("vercel", { sub: "attacker", email: victim, email_verified: false });
  const owner = await signIn("google", { sub: "owner", email: victim, email_verified: true });
  expect((await joinAs(owner)).email).toBe(victim);
});

it("gives no admin rights by domain to an unverified address", async () => {
  expect(await actsAs(await signIn("vercel", { sub: "attacker", email: "x@staff.test" })))
    .toMatchObject({ admin: false, schedulingAdmin: false });
  expect(await actsAs(await signIn("vercel", { sub: "staff", email: "y@staff.test", email_verified: true })))
    .toMatchObject({ admin: true, schedulingAdmin: true });
});

it("keeps a Roblox account under its own identity in calls, scheduling and deletion", async () => {
  const own = "4242@roblox.placeholder.invalid";
  const cookie = await signIn("roblox", { sub: "4242" });
  expect(await actsAs(cookie)).toMatchObject({ admin: false, ownsCode: true, call: own, scheduling: own });
  expect(await erased(cookie)).toEqual({ status: 200, email: own });
});

it.each([true, false])("never lets another provider claim a Roblox account's address (verified: %s)", async (verified) => {
  const cookie = await signIn("google", { sub: "attacker", email: "4242@roblox.placeholder.invalid", email_verified: verified });
  expect(await actsAs(cookie)).toMatchObject({ call: "attacker@google.placeholder.invalid" });
  expect(await erased(cookie)).toEqual({ status: 200, email: "attacker@google.placeholder.invalid" });
});

it("tells the browser the same address the servers use", async () => {
  const cookie = await signIn("google", { sub: "attacker", email: victim, email_verified: false });
  const session = await auth.handler(request("/api/auth/get-session", cookie));
  expect((await session.json()).user.email).toBe("attacker@google.placeholder.invalid");
});

it("leaves someone else's copied voice alone when the address is unverified", async () => {
  const { createVoiceToken, voiceOwnerId } = await import("../src/lib/tts-voice");
  const { POST } = await import("../src/app/api/tts/voices/delete/route");
  const token = await createVoiceToken({ voiceId: "clone", voiceName: "Victim", ownerId: voiceOwnerId(victim), agreedCompanies: [] });
  const remove = async (cookie: string) => (await POST(request("/api/tts/voices/delete", cookie, { token }))).status;
  const deletions = () => sent.filter(({ url, method }) => url.endsWith("/voices/clone") && method === "DELETE").length;
  expect(await remove(await signIn("google", { sub: "attacker", email: victim, email_verified: false }))).toBe(403);
  expect(deletions()).toBe(0);
  expect(await remove(await signIn("google", { sub: "owner", email: victim, email_verified: true }))).toBe(200);
  expect(deletions()).toBe(1);
});

it("proves nothing from an unverified session whose account cookie is missing or belongs to someone else", async () => {
  const attacker = await signIn("vercel", { sub: "attacker", email: victim, email_verified: false }, beforeThisRule());
  const roblox = await signIn("roblox", { sub: "4242" });
  const split = (cookie: string, account: boolean) =>
    cookie.split("; ").filter((pair) => pair.includes("account_data") === account).join("; ");
  for (const cookie of [split(attacker, false), `${split(attacker, false)}; ${split(roblox, true)}`]) {
    const claims = await joinAs(cookie);
    expect(claims.email).toBeUndefined();
    expect(claims).toMatchObject({ isSuperAdmin: false });
    expect(claims.userId).toEqual(expect.not.stringContaining("@"));
    expect(await erased(cookie)).toEqual({ status: 403, email: undefined });
  }
});

it("accepts the development sign-in's address only in development", async () => {
  development.on = true;
  vi.resetModules();
  auth = (await import("../src/lib/auth")).auth;
  const response = await post("sign-up/email", { name: "Host", email: "dev@example.test", password: "test-password" });
  expect(response.status).toBe(200);
  const cookie = cookiesOf(response);
  expect((await joinAs(cookie)).email).toBe("dev@example.test");
  development.on = false;
  expect((await joinAs(cookie)).email).toBeUndefined();
});

it.each([
  { configured: "", accepted: "354185850500-ivrl68hu3fdeeiflj9fnr2vrk2gs4dq4.apps.googleusercontent.com" },
  { configured: "google-android", accepted: "google-android" },
])("signs in a Google token made for the Android app and no other client (configured: '$configured')", async ({ configured, accepted }) => {
  vi.stubEnv("GOOGLE_ANDROID_CLIENT_ID", configured);
  vi.resetModules();
  const server = (await import("../src/lib/auth")).auth;
  const statusFor = async (audience: string) => {
    const token = await new SignJWT({ sub: "owner", email: victim, email_verified: true })
      .setProtectedHeader({ kid: "fixture", alg: "RS256" }).setIssuedAt().setExpirationTime("5m")
      .setIssuer(issuers.google.iss).setAudience(audience).sign(key.privateKey);
    return (await post("sign-in/social", { provider: "google", disableRedirect: true, idToken: { token } }, "", server)).status;
  };
  expect(await statusFor(accepted)).toBe(200);
  expect(await statusFor("another-app")).toBe(401);
});
