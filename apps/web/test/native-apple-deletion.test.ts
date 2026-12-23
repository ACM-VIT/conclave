import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/dev-auth", () => import("../src/lib/dev-auth"));
vi.mock("@/lib/site-url", () => import("../src/lib/site-url"));
vi.mock("@/lib/apple-token-revocation", () => import("../src/lib/apple-token-revocation"));
vi.mock("@/lib/sfu-url", () => import("../src/lib/sfu-url"));
vi.mock("@/lib/tts-voice", () => import("../src/lib/tts-voice"));

afterEach(() => {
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

const signIn = async (returnedSubject: string) => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", "development-test-secret-secret-12345678");
  vi.stubEnv("SFU_URL", "http://localhost:3731");
  vi.stubEnv("APPLE_CLIENT_ID", "test.conclave.web");
  vi.stubEnv("APPLE_CLIENT_SECRET", "web-secret");
  vi.stubEnv("APPLE_APP_CLIENT_SECRET", "native-secret");
  vi.stubEnv("APPLE_APP_BUNDLE_IDENTIFIER", bundle);
  const requests = new Map<string, URLSearchParams>();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.set(url, new URLSearchParams(String(options?.body)));
    if (url === issuer + "/auth/keys") return Response.json({ keys: [jwk] });
    if (url === issuer + "/auth/token") {
      return Response.json({ id_token: await token(returnedSubject), refresh_token: "native-refresh" });
    }
    if (url === issuer + "/auth/revoke") return new Response(null, { status: 200 });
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
  }, { "x-conclave-apple-code": "one-use-code" });
  const jar = new Map(response.headers.getSetCookie().map((line) => {
    const pair = line.split(";")[0];
    return [pair.slice(0, pair.indexOf("=")), pair];
  }));
  const remove = () => post("delete-user", {}, { cookie: [...jar.values()].join("; ") });
  return { requests, response, remove };
};

it("exchanges the iPhone code and revokes the bound refresh token on deletion", async () => {
  const { requests, response, remove } = await signIn("owner");
  expect(response.status).toBe(200);
  expect(requests.get(issuer + "/auth/token")?.get("code")).toBe("one-use-code");
  expect(await response.text()).not.toContain("native-refresh");
  expect((await remove()).status).toBe(200);
  const revoke = requests.get(issuer + "/auth/revoke");
  expect(revoke?.get("token")).toBe("native-refresh");
  expect(revoke?.get("client_id")).toBe(bundle);
  expect(revoke?.get("client_secret")).toBe("native-secret");
});

it("does not bind a grant for a different Apple account", async () => {
  const { response, remove, requests } = await signIn("other");
  expect(response.status).toBe(400);
  expect((await remove()).status).toBe(401);
  expect(requests.has(issuer + "/auth/revoke")).toBe(false);
});
