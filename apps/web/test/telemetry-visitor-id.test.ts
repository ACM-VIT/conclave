// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const KEY = "phc_test_project";
const OLD_ID = "0196f0a1-0000-7000-8000-0000000000aa";
const SDK_STORE = `ph_${KEY}_posthog`;
const ID_COOKIE = "conclave_telemetry_id";
const EXTENSION = "posthog-js/dist/exception-autocapture";
const YEAR_SECONDS = 365 * 24 * 3600;

type SentEvent = { event: string; properties: Record<string, unknown> };

let sent: SentEvent[] = [];
let releaseSdk = () => {};

const browserRequest = class extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init);
    Object.defineProperty(this, "keepalive", { value: init?.keepalive === true });
  }
};

const cookies = () =>
  Object.fromEntries(
    document.cookie
      .split("; ")
      .filter(Boolean)
      .map((entry) => [entry.slice(0, entry.indexOf("=")), decodeURIComponent(entry.slice(entry.indexOf("=") + 1))]),
  );

const clearCookies = () => {
  for (const name of Object.keys(cookies())) document.cookie = `${name}=; Max-Age=0; Path=/`;
};

const localEntries = () =>
  Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? "").map(
    (key) => [key, localStorage.getItem(key)] as const,
  );

const recordCookieWrites = () => {
  const writes: string[] = [];
  const prototype: object = Object.getPrototypeOf(document);
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => Reflect.get(prototype, "cookie", document) as string,
    set: (value: string) => {
      writes.push(value);
      Reflect.set(prototype, "cookie", value, document);
    },
  });
  return writes;
};

const setUrl = (url: string) =>
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(url);

const refuseCookies = () =>
  Object.defineProperty(document, "cookie", { configurable: true, get: () => "", set: () => {} });

const reportOnAPageLoad = async () => {
  sent = [];
  vi.resetModules();
  const { telemetry } = await import("../src/app/lib/telemetry");
  telemetry.captureException(new TypeError("Meet Mira"), { source: "react_error_boundary" });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  return sent[0].properties;
};

beforeEach(() => {
  sent = [];
  localStorage.clear();
  sessionStorage.clear();
  clearCookies();
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", KEY);
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_DEV", "1");
  vi.stubGlobal("Request", browserRequest);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (resource: unknown, init?: RequestInit) => {
      if (!String(resource).includes("/ingest/")) return new Response("not found", { status: 404 });
      sent.push(...(JSON.parse(String(init?.body)) as { batch: SentEvent[] }).batch);
      return new Response('{"status":1}', { status: 200 });
    }),
  );
  Object.defineProperty(navigator, "webdriver", { configurable: true, get: () => false });
});

afterEach(() => {
  releaseSdk();
  releaseSdk = () => {};
  vi.doUnmock(EXTENSION);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "cookie");
  setUrl("http://localhost:3000/");
});

it("keeps the browser's id in one cookie and nowhere else", async () => {
  history.replaceState(null, "", "/mira-secret-room");
  const { distinct_id } = await reportOnAPageLoad();

  expect(cookies()).toEqual({ [ID_COOKIE]: distinct_id });
  expect(localEntries()).toEqual([]);
  expect(JSON.stringify(Object.entries(sessionStorage))).not.toMatch(/mira-secret-room/);
});

it("ends the cookie 365 days after the last visit, and keeps the id until then", async () => {
  document.cookie = `${ID_COOKIE}=${OLD_ID}; Max-Age=60; Path=/`;
  const writes = recordCookieWrites();
  const { distinct_id, $device_id } = await reportOnAPageLoad();

  expect([distinct_id, $device_id]).toEqual([OLD_ID, OLD_ID]);
  expect(writes.filter((write) => write.startsWith(`${ID_COOKIE}=`))).toEqual([
    `${ID_COOKIE}=${OLD_ID}; Max-Age=${YEAR_SECONDS}; Path=/; SameSite=Lax`,
  ]);
});

it("marks the cookie Secure on https, for this host only", async () => {
  setUrl("https://conclave.example.org/mira-secret-room");
  const writes = recordCookieWrites();
  const { distinct_id } = await reportOnAPageLoad();

  expect(writes).toEqual([`${ID_COOKIE}=${String(distinct_id)}; Max-Age=${YEAR_SECONDS}; Path=/; SameSite=Lax; Secure`]);
});

it("never brings an ended id back from what posthog-js left in localStorage", async () => {
  localStorage.setItem(SDK_STORE, JSON.stringify({ distinct_id: OLD_ID, $device_id: OLD_ID, email: "mira@example.test" }));
  localStorage.setItem(`${SDK_STORE}__flags`, JSON.stringify({ $flag: OLD_ID }));
  localStorage.setItem("conclave:display-name", "Mira");
  const properties = await reportOnAPageLoad();

  expect(properties.distinct_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(JSON.stringify(properties)).not.toContain(OLD_ID);
  expect(localEntries()).toEqual([["conclave:display-name", "Mira"]]);
});

it("removes the cookie posthog-js kept the id and the meeting link in", async () => {
  const kept = { distinct_id: OLD_ID, $initial_person_info: { u: "https://conclave.example/mira-secret-room" } };
  document.cookie = `${SDK_STORE}=${encodeURIComponent(JSON.stringify(kept))}; Path=/`;
  const { distinct_id } = await reportOnAPageLoad();

  expect(cookies()).toEqual({ [ID_COOKIE]: distinct_id });
});

it("sends nothing a script left in the SDK's stores or in the cookie", async () => {
  const planted = JSON.stringify({ $browser: "Opera", source: "call_log", call_log: "Meet Mira", email: "mira@example.test" });
  localStorage.setItem(SDK_STORE, planted);
  sessionStorage.setItem(SDK_STORE, planted);
  document.cookie = `${ID_COOKIE}=mira@example.test; Path=/`;
  const properties = await reportOnAPageLoad();

  expect(properties.distinct_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(cookies()[ID_COOKIE]).toBe(properties.distinct_id);
  expect(properties.$browser).not.toBe("Opera");
  expect(JSON.stringify(properties)).not.toMatch(/mira/i);
});

it("keeps no id at all in a browser that refuses cookies", async () => {
  refuseCookies();
  const first = await reportOnAPageLoad();

  expect(first.distinct_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(localEntries()).toEqual([]);
  expect((await reportOnAPageLoad()).distinct_id).not.toBe(first.distinct_id);
});

it("names the same browser in a report sent before the SDK has loaded", async () => {
  document.cookie = `${ID_COOKIE}=${OLD_ID}; Path=/`;
  vi.doMock(EXTENSION, async (importOriginal) => {
    await new Promise<void>((resolve) => (releaseSdk = resolve));
    return importOriginal();
  });
  vi.resetModules();
  const { telemetry } = await import("../src/app/lib/telemetry");
  telemetry.capture("meet_join_attempt", { joinMode: "meeting", isAdmin: false }, { immediate: true });

  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].properties.distinct_id).toBe(OLD_ID);
});
