import { describe, expect, it } from "vitest";
import {
  isAccountKey,
  isPersonKey,
  publicUserKey,
} from "../src/meeting-identity.server";
import { cutName, holdsEmailAddress, publicName } from "../src/public-name";

const secret = "a-server-secret";
const scope = { clientId: "conclave", roomId: "abc-mnop-xyz" };
const email = "ada@example.com";

describe("the public key of a signed-in person", () => {
  const key = publicUserKey(secret, scope, email);

  it("is the same on every server that shares the secret", () => {
    expect(key).toBe("person_758ab7468483c370256f6d33eb9ff98d");
    expect(isPersonKey(key)).toBe(true);
    expect(isAccountKey(key)).toBe(false);
  });

  it("does not follow a person to another meeting, tenant or server secret", () => {
    const others = [
      publicUserKey(secret, { ...scope, roomId: "another-room" }, email),
      publicUserKey(secret, { ...scope, clientId: "another-tenant" }, email),
      publicUserKey("another-secret", scope, email),
      publicUserKey(secret, scope, "ben@example.com"),
      publicUserKey(secret, { clientId: "conclave\",\"abc", roomId: "mnop" }, email),
    ];
    expect(new Set([key, ...others]).size).toBe(others.length + 1);
  });

  it("leaves a guest key as it is", () => {
    const guest = "guest-gp_AAAAAAAAAAAAAAAAAAAAAA";
    expect(publicUserKey(secret, scope, guest)).toBe(guest);
  });
});

describe("a name others may see", () => {
  it.each([
    ["  Ada   Lovelace ", "Ada Lovelace"],
    ["Sam@Acme", "Sam@Acme"],
    ["DJ @ home", "DJ @ home"],
    ["ada@example.com", ""],
    ["Ada (ada@example.com)", ""],
    [undefined, ""],
  ])("shows %j as %j", (name, shown) => {
    expect(publicName(name)).toBe(shown);
  });

  it("is cut to a length only when no address can lose its domain", () => {
    expect(cutName("Ada Lovelace", 3)).toBe("Ada");
    expect(cutName(`${"a".repeat(40)}@example.com`, 40)).toBe(`${"a".repeat(40)}@example.com`);
  });

  it("answers a hostile name in linear time", () => {
    const started = performance.now();
    holdsEmailAddress("a".repeat(500_000));
    holdsEmailAddress("a@".repeat(250_000));
    holdsEmailAddress(`a@${"b".repeat(500_000)}`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
