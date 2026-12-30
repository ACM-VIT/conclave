import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findRoomSfu, resolveConfiguredOwnerSfuUrl } from "../src/lib/sfu-routing-policy";

const A = "https://sfu-a.example";
const B = "https://sfu-b.example";
const ELSEWHERE = "https://attacker.example";

type Entry = Record<string, unknown>;
type Answer = Entry | (() => Promise<Response>);

const at = (url: string): Entry => ({ assignment: { instanceId: url, instanceUrl: url } });
const free: Entry = { accepting: true, assignment: null };
const draining: Entry = { accepting: false, draining: true, assignment: null };
const down = async (): Promise<Response> => {
  throw new Error("connection refused");
};

let asked: Array<{ url: string; body: unknown }>;
beforeEach(() => {
  asked = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const find = (
  answers: Record<string, Answer | Answer[]>,
  { reserve = true, directSfuUrls = [] as string[] } = {},
) => {
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const { origin } = new URL(input);
    asked.push({ url: input, body: JSON.parse(String(init.body)) });
    const given = answers[origin];
    const answer = Array.isArray(given) ? given.shift() : given;
    if (typeof answer === "function") return answer();
    return Response.json({
      roomId: "room", registryMode: "redis", accepting: true, draining: false, local: false, rtpCapabilities: null, ...answer,
    });
  });
  return findRoomSfu({
    candidateSfuUrls: Object.keys(answers), directSfuUrls, secret: "s", clientId: "conclave", roomId: "room", joinMode: "meeting", reserve,
  });
};

describe("finding the server for a room", () => {
  it("asks every server once and goes where the room is, whoever says so", async () => {
    expect(await find({ [A]: at(B), [B]: { ...at(B), local: true } })).toMatchObject({ ok: true, url: B, roomId: "room" });
    expect(asked.map(({ url }) => url)).toEqual([A, B].map((url) => `${url}/routing/entries/conclave/room?joinMode=meeting`));
    expect(asked[0].body).toEqual({ reserve: true, sharedRegistryOnly: true });
  });

  it.each([
    ["names a direct address the web app lists", [`${B}:8443`, `${A}:8443/`], `${A}:8443`],
    ["leaves out one it does not list", [`${B}:8443`], null],
  ])("%s", async (_what, directSfuUrls, directUrl) => {
    const entry = { ...at(A), directUrl: `${A}:8443` };
    expect(await find({ [A]: entry }, { directSfuUrls })).toMatchObject({ ok: true, url: A, directUrl });
  });

  it("does not wait for a server that hangs", async () => {
    const hangs = () => new Promise<Response>(() => {});
    expect(await find({ [A]: hangs, [B]: at(B) })).toMatchObject({ ok: true, url: B });
  });

  it("goes to a draining server that already has the room", async () => {
    expect(await find({ [A]: { ...draining, ...at(A) }, [B]: down })).toMatchObject({ ok: true, url: A });
  });

  it("passes over a draining or unhealthy server for one that takes the room", async () => {
    expect(await find({ [A]: draining, [B]: at(B) })).toMatchObject({ ok: true, url: B });
    expect(await find({ [A]: { accepting: false, assignment: null }, [B]: at(B) })).toMatchObject({ ok: true, url: B });
  });

  it("says so when every server is draining, and only then", async () => {
    expect(await find({ [A]: draining, [B]: draining })).toEqual({ ok: false, reason: "all-draining" });
    expect(await find({ [A]: draining, [B]: down })).toEqual({ ok: false, reason: "placement-unavailable" });
  });

  it("asks again after a lost request, and not after a refusal", async () => {
    expect(await find({ [A]: [down, at(A)] })).toMatchObject({ ok: true, url: A });
    asked = [];
    expect(await find({ [A]: draining })).toMatchObject({ ok: false });
    expect(asked).toHaveLength(1);
  });

  it("takes a place that only one server knows of when there is only one server", async () => {
    const alone: Entry = { registryMode: "local", local: true, assignment: { instanceId: "sfu-a" } };
    expect(await find({ [A]: alone })).toMatchObject({ ok: true, url: A });
    const unshared: Entry = { registryMode: "local", accepting: false, assignment: null };
    expect(await find({ [A]: unshared, [B]: unshared })).toEqual({ ok: false, reason: "unsafe-local-registry" });
  });

  it("never sends anyone to a server that is not configured", async () => {
    expect(await find({ [A]: at(ELSEWHERE) })).toEqual({ ok: false, reason: "placement-unavailable" });
  });

  it("names the server that would take a free room when nothing is to be held", async () => {
    expect(await find({ [A]: draining, [B]: free }, { reserve: false })).toMatchObject({ ok: true, url: B });
    expect(asked[0].body).toMatchObject({ reserve: false });
    expect(await find({ [A]: free })).toEqual({ ok: false, reason: "placement-unavailable" });
  });
});

describe("resolveConfiguredOwnerSfuUrl", () => {
  const candidates = [
    "https://sfu-a.example",
    "https://sfu-b.example:8443/",
  ];

  it("returns the configured origin for a matching owner URL", () => {
    expect(
      resolveConfiguredOwnerSfuUrl(
        "https://sfu-b.example:8443/socket?ignored=true#fragment",
        candidates,
      ),
    ).toBe("https://sfu-b.example:8443");
  });

  it("normalizes default ports when matching origins", () => {
    expect(
      resolveConfiguredOwnerSfuUrl("https://sfu-a.example:443/", candidates),
    ).toBe("https://sfu-a.example");
  });

  it("rejects an owner outside the configured pool", () => {
    expect(
      resolveConfiguredOwnerSfuUrl("https://attacker.example", candidates),
    ).toBeNull();
  });

  it("rejects credentialed and non-http owner URLs", () => {
    expect(
      resolveConfiguredOwnerSfuUrl("https://user@sfu-a.example", candidates),
    ).toBeNull();
    expect(resolveConfiguredOwnerSfuUrl("file:///tmp/sfu", candidates)).toBeNull();
  });
});
