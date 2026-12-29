import { describe, expect, it } from "vitest";
import { normalizeSfuRegion } from "../server/regions.js";
import {
  LocalRoomRegistry,
  hasUsableLeaseDeadline,
  roomLeaseSafetyMarginMs,
} from "../server/roomRegistry.js";

const ROOM = {
  channelId: "conclave:room-1",
  clientId: "conclave",
  roomId: "room-1",
};

describe("room placement registry", () => {
  it("returns one immutable reservation to concurrent first joins", async () => {
    let now = 1_000;
    const registry = new LocalRoomRegistry({
      instanceId: "sfu-a",
      instanceUrl: "https://sfu-a.example",
      region: normalizeSfuRegion("me-central")!,
      ttlMs: 45_000,
      placementTtlMs: 20_000,
      now: () => now++,
    });

    const results = await Promise.all(
      Array.from({ length: 32 }, () => registry.reservePlacement(ROOM)),
    );

    expect(results.every((result) => result.ok)).toBe(true);
    expect(
      new Set(
        results.map((result) =>
          result.ok
            ? `${result.placement.instanceId}:${result.placement.updatedAt}`
            : "lost",
        ),
      ),
    ).toEqual(new Set(["sfu-a:1000"]));
    await expect(registry.getPlacement(ROOM.channelId)).resolves.toMatchObject({
      kind: "placement",
      instanceId: "sfu-a",
      region: "me-central",
      expiresAt: 21_000,
    });
  });

  it("allocates fresh generations across released rooms even if its clock moves backwards", async () => {
    let now = 1000;
    const registry = new LocalRoomRegistry({ instanceId: "local", ttlMs: 45_000, now: () => now });
    const generations = [];
    for (const roomId of ["first", "second", "first"]) {
      const input = { clientId: ROOM.clientId, roomId, channelId: `${ROOM.clientId}:${roomId}` };
      const claim = await registry.claimRoom(input);
      expect(claim.ok).toBe(true);
      if (!claim.ok) throw new Error("Room claim failed");
      generations.push(claim.generation);
      await registry.releaseRoom(input.channelId);
      now -= 1;
    }
    expect(generations).toEqual([1000, 1001, 1002]);
  });

  it("lets an abandoned reservation expire without claiming room ownership", async () => {
    let now = 1_000;
    const registry = new LocalRoomRegistry({
      instanceId: "sfu-a",
      instanceUrl: "https://sfu-a.example",
      ttlMs: 45_000,
      placementTtlMs: 5_000,
      now: () => now,
    });

    const first = await registry.reservePlacement(ROOM);
    expect(first.ok).toBe(true);
    now = 6_001;
    await expect(registry.getPlacement(ROOM.channelId)).resolves.toBeNull();

    const second = await registry.reservePlacement(ROOM);
    expect(second).toMatchObject({
      ok: true,
      placement: { updatedAt: 6_001, expiresAt: 11_001 },
    });
    await expect(registry.getOwner(ROOM.channelId)).resolves.toBeNull();
  });

  it("prevents a non-selected instance from converting placement into ownership", async () => {
    const registry = new LocalRoomRegistry({
      instanceId: "sfu-b",
      instanceUrl: "https://sfu-b.example",
      ttlMs: 45_000,
      now: () => 1_000,
    });
    registry.rememberPlacement({
      kind: "placement",
      ...ROOM,
      instanceId: "sfu-a",
      instanceUrl: "https://sfu-a.example",
      region: "me-central",
      updatedAt: 1_000,
      expiresAt: 21_000,
    });

    await expect(registry.claimRoom(ROOM)).resolves.toMatchObject({
      ok: false,
      owner: { kind: "placement", instanceId: "sfu-a" },
    });
  });

  it("uses the direct instance URL to fence duplicate instance IDs", async () => {
    const registry = new LocalRoomRegistry({
      instanceId: "duplicate-id",
      instanceUrl: "https://sfu-b.example",
      ttlMs: 45_000,
      now: () => 1_000,
    });
    registry.rememberPlacement({
      kind: "placement",
      ...ROOM,
      instanceId: "duplicate-id",
      instanceUrl: "https://sfu-a.example",
      updatedAt: 1_000,
      expiresAt: 21_000,
    });

    await expect(registry.claimRoom(ROOM)).resolves.toMatchObject({
      ok: false,
      owner: { instanceUrl: "https://sfu-a.example" },
    });
  });
});

describe("confirmed room lease fencing", () => {
  it("leaves at least one renewal cadence between local fencing and Redis expiry", () => {
    expect(roomLeaseSafetyMarginMs(45_000, 15_000)).toBe(30_000);
  });

  it("uses a monotonic deadline so wall-clock adjustments cannot extend a lease", () => {
    expect(hasUsableLeaseDeadline(30_000, 29_999)).toBe(true);
    expect(hasUsableLeaseDeadline(30_000, 30_000)).toBe(false);
    expect(hasUsableLeaseDeadline(undefined, 1)).toBe(false);
  });
});
