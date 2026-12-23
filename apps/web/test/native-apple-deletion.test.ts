import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/dev-auth", () => import("../src/lib/dev-auth"));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/apple-token-revocation", () => import("../src/lib/apple-token-revocation"));
vi.mock("@/lib/sfu-url", () => import("../src/lib/sfu-url"));
vi.mock("@/lib/tts-voice", () => import("../src/lib/tts-voice"));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const origin = "http://localhost:3710";
const bundle = "test.conclave.app";
const issuer = "https://appleid.apple.com";
const key = await generateKeyPair("RS256");
const jwk = { ...await exportJWK(key.publicKey), kid: "fixture", alg: "RS256" };
const token = (subject: string) =>
  new SignJWT({ email: "apple@example.test", email_verified: true })
    .setProtectedHeader({ kid: "fixture", alg: "RS256" })
    .setIssuedAt().setExpirationTime("5m").setSubject(subject).setAudience(bundle)
    .setIssuer(issuer).sign(key.privateKey);

type AppleCase = { subject?: string; code?: string | null; secret?: string; exchange?: () => Promise<Response>; revoke?: number };

const signIn = async ({
  subject = "owner", code = "one-use-code", secret = "native-secret", exchange, revoke = 200,
}: AppleCase = {}) => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", "development-test-secret-secret-12345678");
  vi.stubEnv("SFU_URL", "http://localhost:3731");
  vi.stubEnv("APPLE_CLIENT_ID", "test.conclave.web");
  vi.stubEnv("APPLE_CLIENT_SECRET", "web-secret");
  vi.stubEnv("APPLE_APP_CLIENT_SECRET", secret);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("APPLE_APP_BUNDLE_IDENTIFIER", bundle);
  const requests = new Map<string, URLSearchParams>();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, options?: RequestInit) => {
    if (options?.redirect === "error") throw new TypeError("Cloudflare Workers refuse redirect: error");
    const url = input instanceof Request ? input.url : String(input);
    requests.set(url, new URLSearchParams(String(options?.body)));
    if (url === issuer + "/auth/keys") return Response.json({ keys: [jwk] });
    if (url === issuer + "/auth/token") {
      return exchange ? exchange() : Response.json({ id_token: await token(subject), refresh_token: "native-refresh" });
    }
    if (url === issuer + "/auth/revoke") return new Response(null, { status: revoke });
    if (url === "http://localhost:3731/account/delete") return Response.json({ success: true });
    throw new Error("Unexpected provider");
  });
  const { auth } = await import("../src/lib/auth");
  const post = (path: string, body: object, extra: Record<string, string>) =>
    auth.handler(new Request(origin + "/api/auth/" + path, {
      method: "POST", headers: { origin, "content-type": "application/json", ...extra },
      body: JSON.stringify(body),
    }));
  const response = await post("sign-in/social", {
    provider: "apple", disableRedirect: true, idToken: { token: await token("owner") },
  }, code === null ? {} : { "x-conclave-apple-code": code });
  const jar = new Map(response.headers.getSetCookie().map((line) => {
    const pair = line.split(";")[0];
    return [pair.slice(0, pair.indexOf("=")), pair];
  }));
  const remove = () => post("delete-user", {}, { cookie: [...jar.values()].join("; ") });
  return { requests, response, remove };
};

it("exchanges the iPhone code and revokes the bound refresh token on deletion", async () => {
  const { requests, response, remove } = await signIn();
  expect(response.status).toBe(200);
  expect(requests.get(issuer + "/auth/token")?.get("code")).toBe("one-use-code");
  expect(await response.text()).not.toContain("native-refresh");
  const removed = await remove();
  expect(removed.status).toBe(200);
  expect(await removed.json()).toMatchObject({ success: true, message: "Account deleted." });
  const revoke = requests.get(issuer + "/auth/revoke");
  expect(revoke?.get("token")).toBe("native-refresh");
  expect(revoke?.get("client_id")).toBe(bundle);
  expect(revoke?.get("client_secret")).toBe("native-secret");
});

it.each<[string, AppleCase, boolean]>([
  ["the app sends no code", { code: null }, false],
  ["the app secret is not configured", { secret: "" }, false],
  ["Apple refuses the code", { exchange: async () => Response.json({ error: "invalid_grant" }, { status: 400 }) }, false],
  ["Apple cannot be reached", { exchange: async () => { throw new TypeError("fetch failed"); } }, false],
  ["Apple answers for another person", { subject: "other" }, false],
  ["Apple refuses the revocation", { revoke: 400 }, true],
])("signs in and deletes with a pointer to the Apple settings when %s", async (_, options, revokes) => {
  const { response, remove, requests } = await signIn(options);
  expect(response.status).toBe(200);
  const removed = await remove();
  expect(removed.status).toBe(200);
  expect(removed.headers.getSetCookie().some((value) => /session_token=.*Max-Age=0/i.test(value))).toBe(true);
  expect(await removed.json()).toMatchObject({ success: true, message: expect.stringContaining("Sign in with Apple") });
  expect(requests.has(issuer + "/auth/revoke")).toBe(revokes);
});
