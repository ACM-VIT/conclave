import { afterEach, describe, expect, it, vi } from "vitest";
import { readStoredGuest, storeGuest } from "../src/app/lib/stored-guest";

afterEach(() => vi.unstubAllGlobals());

const guest = { id: "guest-1", name: "Ben" };

describe("the name a guest gave last time", () => {
  it("is no name, and stops nothing, in a browser that refuses storage", () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });

    expect(readStoredGuest()).toBeNull();
    expect(() => storeGuest(guest)).not.toThrow();
    expect(() => storeGuest(null)).not.toThrow();
  });

  it("is kept in a browser that has storage, until they sign in", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => kept.set(key, value),
        removeItem: (key: string) => kept.delete(key),
      },
    });

    storeGuest(guest);
    expect(JSON.parse(readStoredGuest()!)).toEqual(guest);
    storeGuest(null);
    expect(readStoredGuest()).toBeNull();
  });
});
