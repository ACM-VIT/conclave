import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../config/config.js";
import { createWebinar } from "../server/controlPlane/webinarCommands.js";
import { createSfuApp } from "../server/http/createApp.js";
import { normalizeSfuRegion } from "../server/regions.js";
import {
  LocalRoomRegistry,
  type RoomAssignmentRecord,
  type RoomOwnerRecord,
  type RoomPlacementRecord,
  type RoomRegistry,
} from "../server/roomRegistry.js";
import { createSfuState, type SfuState } from "../server/state.js";
import type { RedisPublisherHealth } from "../server/socket/redisPublisher.js";

const servers: Server[] = [];

class SharedTestRoomRegistry implements RoomRegistry {
  mode = "redis" as const;

  constructor(
    readonly instanceId: string,
    readonly instanceUrl: string,
    private readonly assignments: Map<string, RoomAssignmentRecord>,
  ) {}

  directUrl?: string;

  async start(): Promise<void> {}
  async close(): Promise<void> {}

  async getOwner(channelId: string): Promise<RoomOwnerRecord | null> {
    const assignment = this.assignments.get(channelId);
    return assignment?.kind === "placement" ? null : assignment ?? null;
  }

  async getPlacement(channelId: string): Promise<RoomPlacementRecord | null> {
    const assignment = this.assignments.get(channelId);
    return assignment?.kind === "placement" ? assignment : null;
  }

  async getAssignment(channelId: string): Promise<RoomAssignmentRecord | null> {
    return this.assignments.get(channelId) ?? null;
  }

  async reservePlacement(input: {
    channelId: string;
    clientId: string;
    roomId: string;
  }) {
    const existing = this.assignments.get(input.channelId);
    if (existing) {
      return existing.kind === "placement" && this.isLocalOwner(existing)
        ? { ok: true as const, placement: existing }
        : { ok: false as const, assignment: existing };
    }
    const now = Date.now();
    const placement: RoomPlacementRecord = {
      kind: "placement",
      ...input,
      instanceId: this.instanceId,
      instanceUrl: this.instanceUrl,
      directUrl: this.directUrl,
      updatedAt: now,
      expiresAt: now + 20_000,
    };
    // There is no await between the shared read and write. This models the
    // single Redis Lua critical section used by production reservations.
    this.assignments.set(input.channelId, placement);
    return { ok: true as const, placement };
  }

  async claimRoom(): Promise<never> {
    throw new Error("not used in placement HTTP tests");
  }

  async renewRoom(): Promise<never> {
    throw new Error("not used in placement HTTP tests");
  }

  async releaseRoom(channelId: string): Promise<void> {
    const assignment = this.assignments.get(channelId);
    if (this.isLocalOwner(assignment)) {
      this.assignments.delete(channelId);
    }
  }

  holdsLease(): boolean {
    return true;
  }

  isLocalOwner(owner: RoomAssignmentRecord | null | undefined): boolean {
    return Boolean(
      owner &&
        owner.instanceId === this.instanceId &&
        owner.instanceUrl === this.instanceUrl,
    );
  }
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

const startPlacementApp = async (options?: {
  draining?: boolean;
  registry?: RoomRegistry;
  getSocketAdapterHealth?: () => RedisPublisherHealth;
  identity?: { instanceId: string; deployId: string | null };
}) => {
  const registry =
    options?.registry ??
    new LocalRoomRegistry({
      instanceId: "sfu-a",
      instanceUrl: "https://sfu-a.example",
      region: normalizeSfuRegion("me-central")!,
      ttlMs: 45_000,
    });
  const state = createSfuState({
    isDraining: options?.draining,
    roomRegistry: registry,
  });
  const app = createSfuApp({ state, config: { ...config, ...options?.identity }, getSocketAdapterHealth: options?.getSocketAdapterHealth });
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Placement test server did not bind a TCP port");
  }
  return {
    state,
    registry,
    url: `http://127.0.0.1:${address.port}`,
  };
};

const reserve = (url: string, roomId = "room-1") =>
  fetch(`${url}/routing/placements/conclave/${roomId}`, {
    method: "POST",
    headers: { "x-sfu-secret": config.sfuSecret },
  });

describe("room placement HTTP API", () => {
  it("exposes publishing failures in health and rejects new placements until recovery", async () => {
    let healthy = false;
    const { state, url } = await startPlacementApp({ getSocketAdapterHealth: () => ({ healthy, pending: 0, pendingBytes: 0, dropped: 4, recovering: !healthy }) });
    state.workers.push({ closed: false } as (typeof state.workers)[number]);
    expect((await fetch(`${url}/health`)).status).toBe(503);
    expect((await reserve(url)).status).toBe(503);
    const status = await fetch(`${url}/status`, { headers: { "x-sfu-secret": config.sfuSecret } });
    expect(await status.json()).toMatchObject({ healthy: false, socketAdapter: { recovering: true, dropped: 4 } });
    healthy = true;
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect((await reserve(url)).status).toBe(200);
  });
  it("names the SFU instance and the deploy that started it in health, healthy or not", async () => {
    let healthy = false;
    const { state, url } = await startPlacementApp({
      identity: { instanceId: "sfu-b", deployId: "sfu-20261124T101500Z-1a2b3c4d" },
      getSocketAdapterHealth: () => ({ healthy, pending: 0, pendingBytes: 0, dropped: 0, recovering: false }),
    });
    state.workers.push({ closed: false } as (typeof state.workers)[number]);
    for (const expected of [503, 200]) {
      const response = await fetch(`${url}/health`);
      expect(response.status).toBe(expected);
      expect(await response.json()).toMatchObject({ instanceId: "sfu-b", deployId: "sfu-20261124T101500Z-1a2b3c4d" });
      healthy = true;
    }
  });
  it("advertises atomic placement support before web clients call the endpoint", async () => {
    const { url } = await startPlacementApp();
    const response = await fetch(`${url}/status`, {
      headers: { "x-sfu-secret": config.sfuSecret },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      capabilities: { roomPlacement: 1 },
    });
  });

  it("returns the same bounded assignment to concurrent first joins", async () => {
    const { url } = await startPlacementApp();
    const responses = await Promise.all(
      Array.from({ length: 16 }, () => reserve(url)),
    );
    expect(responses.every((response) => response.status === 200)).toBe(true);
    const payloads = (await Promise.all(
      responses.map((response) => response.json()),
    )) as Array<{
      registryMode: string;
      assignment: { instanceId: string; expiresAt: number };
    }>;

    expect(new Set(payloads.map((payload) => payload.registryMode))).toEqual(
      new Set(["local"]),
    );
    expect(
      new Set(
        payloads.map(
          (payload) =>
            `${payload.assignment.instanceId}:${payload.assignment.expiresAt}`,
        ),
      ),
    ).toHaveLength(1);
  });

  it("converges concurrent first joins from different regional candidates", async () => {
    const assignments = new Map<string, RoomAssignmentRecord>();
    const a = await startPlacementApp({
      registry: new SharedTestRoomRegistry(
        "sfu-a",
        "https://sfu-a.example",
        assignments,
      ),
    });
    const b = await startPlacementApp({
      registry: new SharedTestRoomRegistry(
        "sfu-b",
        "https://sfu-b.example",
        assignments,
      ),
    });

    const responses = await Promise.all([
      ...Array.from({ length: 8 }, () => reserve(a.url)),
      ...Array.from({ length: 8 }, () => reserve(b.url)),
    ]);
    const payloads = (await Promise.all(
      responses.map((response) => response.json()),
    )) as Array<{ assignment: { instanceId: string; instanceUrl: string } }>;

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(
      new Set(
        payloads.map(
          ({ assignment }) =>
            `${assignment.instanceId}:${assignment.instanceUrl}`,
        ),
      ).size,
    ).toBe(1);
  });

  it("refuses to place a new room on a draining instance", async () => {
    const { url, registry } = await startPlacementApp({ draining: true });
    const response = await reserve(url);

    expect(response.status).toBe(409);
    await expect(registry.getAssignment("conclave:room-1")).resolves.toBeNull();
  });

  it("places the deploy canary's room on a draining instance only when asked", async () => {
    const { url, registry, state } = await startPlacementApp({ draining: true });
    const response = await fetch(`${url}/routing/placements/conclave/canary-room`, {
      method: "POST",
      headers: { "x-sfu-secret": config.sfuSecret, "content-type": "application/json" },
      body: JSON.stringify({ allowDraining: true }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ local: true });
    await expect(registry.getAssignment("conclave:canary-room")).resolves.toMatchObject({
      kind: "placement",
      instanceId: "sfu-a",
    });
    expect(state.isDraining).toBe(true);
    expect((await reserve(url, "someone-else")).status).toBe(409);
  });

  it("fails closed when the shared reservation operation is degraded", async () => {
    const registry = new LocalRoomRegistry({
      instanceId: "sfu-a",
      instanceUrl: "https://sfu-a.example",
      ttlMs: 45_000,
    });
    registry.reservePlacement = async () => {
      throw new Error("simulated registry outage");
    };
    const { url } = await startPlacementApp({ registry });
    const response = await reserve(url);

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
  });

  describe("asked for a room's entry", () => {
    const healthy = { getSocketAdapterHealth: () => ({ healthy: true, pending: 0, pendingBytes: 0, dropped: 0, recovering: false }) };
    const enter = async (url: string, body: object = { reserve: true, sharedRegistryOnly: false }) => {
      const response = await fetch(`${url}/routing/entries/conclave/room-1`, {
        method: "POST",
        headers: { "x-sfu-secret": config.sfuSecret, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: response.status, entry: await response.json() as Record<string, unknown> };
    };
    const withWorker = (app: Awaited<ReturnType<typeof startPlacementApp>>, createRouter = async () => ({ rtpCapabilities: { codecs: [{ mimeType: "audio/opus" }] }, close() {} })) => {
      app.state.workers.push({ closed: false, createRouter } as unknown as (typeof app.state.workers)[number]);
      return app;
    };
    const placed = { kind: "placement", instanceId: "sfu-a", instanceUrl: "https://sfu-a.example" };

    it("places a free room and says what its router can do, in one request", async () => {
      const { url, registry } = withWorker(await startPlacementApp(healthy));
      expect(await enter(url)).toMatchObject({
        status: 200,
        entry: {
          roomId: "room-1",
          accepting: true,
          local: true,
          assignment: placed,
          rtpCapabilities: { codecs: [{ mimeType: "audio/opus" }] },
        },
      });
      await expect(registry.getPlacement("conclave:room-1")).resolves.toMatchObject(placed);
    });

    it("only looks when it is told not to hold a place", async () => {
      const { url, registry } = withWorker(await startPlacementApp(healthy));
      expect(await enter(url, { reserve: false, sharedRegistryOnly: false })).toMatchObject({
        entry: { accepting: true, assignment: null },
      });
      await expect(registry.getAssignment("conclave:room-1")).resolves.toBeNull();
    });

    it("sends everyone to the server that already has the room, even while it drains", async () => {
      const assignments = new Map<string, RoomAssignmentRecord>();
      const shared = (name: string) => new SharedTestRoomRegistry(name, `https://${name}.example`, assignments);
      const a = withWorker(await startPlacementApp({ ...healthy, registry: shared("sfu-a") }));
      const b = withWorker(await startPlacementApp({ ...healthy, registry: shared("sfu-b") }));
      await enter(a.url, { reserve: true, sharedRegistryOnly: true });
      a.state.isDraining = true;
      for (const { url } of [a, b]) {
        expect(await enter(url, { reserve: true, sharedRegistryOnly: true })).toMatchObject({ entry: { assignment: placed } });
      }
    });

    it.each([
      ["draining", { ...healthy, draining: true }, true],
      ["cut off from its peers", { getSocketAdapterHealth: () => ({ ...healthy.getSocketAdapterHealth(), healthy: false }) }, true],
      ["without a working media worker", healthy, false],
    ])("never places a new room on a server that is %s", async (_label, options, hasWorker) => {
      const app = await startPlacementApp(options);
      if (hasWorker) withWorker(app);
      expect(await enter(app.url)).toMatchObject({ status: 200, entry: { accepting: false, assignment: null } });
      await expect(app.registry.getAssignment("conclave:room-1")).resolves.toBeNull();
    });

    it("names the direct address of the server the room is on, and its own for a room nobody holds", async () => {
      const assignments = new Map<string, RoomAssignmentRecord>();
      const registry = (instanceId: string, directUrl?: string) =>
        Object.assign(new SharedTestRoomRegistry(instanceId, `https://${instanceId}.example`, assignments), { directUrl });
      const a = withWorker(await startPlacementApp({ ...healthy, registry: registry("sfu-a", "https://a-direct.example") }));
      const b = withWorker(await startPlacementApp({ ...healthy, registry: registry("sfu-b") }));
      const look = { reserve: false, sharedRegistryOnly: true };
      expect((await enter(a.url, look)).entry.directUrl).toBe("https://a-direct.example");
      expect((await enter(b.url, look)).entry.directUrl).toBeUndefined();

      await enter(a.url, { reserve: true, sharedRegistryOnly: true });
      expect((await enter(b.url, look)).entry.directUrl).toBe("https://a-direct.example");
      expect((await enter(a.url, look)).entry.directUrl).toBe("https://a-direct.example");
    });

    it("never places a room it cannot share with the other servers", async () => {
      const { url, registry } = withWorker(await startPlacementApp(healthy));
      expect(await enter(url, { reserve: true, sharedRegistryOnly: true })).toMatchObject({
        entry: { registryMode: "local", accepting: false, assignment: null },
      });
      await expect(registry.getAssignment("conclave:room-1")).resolves.toBeNull();
    });

    it("answers without the router's abilities when the worker cannot give them, and asks again later", async () => {
      const createRouter = vi.fn()
        .mockRejectedValueOnce(new Error("busy"))
        .mockResolvedValue({ rtpCapabilities: { codecs: [] }, close() {} });
      const { url } = withWorker(await startPlacementApp(healthy), createRouter);
      expect(await enter(url)).toMatchObject({ entry: { local: true, rtpCapabilities: null } });
      expect(await enter(url)).toMatchObject({ entry: { local: true, rtpCapabilities: { codecs: [] } } });
      await enter(url);
      expect(createRouter).toHaveBeenCalledTimes(2);
    });

    it("does not hold up a join for a worker that stopped answering", async () => {
      let finish = (_router: unknown) => {};
      const createRouter = vi.fn(() => new Promise<never>((resolve) => { finish = resolve as typeof finish; }));
      const close = vi.fn();
      const { url } = withWorker(await startPlacementApp(healthy), createRouter);
      const both = await Promise.all([enter(url), enter(url)]);
      for (const answer of both) expect(answer).toMatchObject({ status: 200, entry: { local: true, rtpCapabilities: null } });
      expect(await enter(url)).toMatchObject({ entry: { rtpCapabilities: null } });
      expect(createRouter).toHaveBeenCalledTimes(1);
      finish({ rtpCapabilities: { codecs: [] }, close });
      await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
      expect(await enter(url)).toMatchObject({ entry: { rtpCapabilities: { codecs: [] } } });
    });

    it("needs the shared secret and says when the registry is down", async () => {
      const { url, registry } = withWorker(await startPlacementApp(healthy));
      expect((await fetch(`${url}/routing/entries/conclave/room-1`, { method: "POST" })).status).toBe(401);
      expect((await enter(url, {})).status).toBe(400);
      registry.reservePlacement = async () => {
        throw new Error("simulated registry outage");
      };
      expect((await enter(url)).status).toBe(503);
    });
  });

  describe("for a webinar attendee", () => {
    const route = async (url: string, step: "rooms" | "placements", slug: string) => {
      const response = await fetch(`${url}/routing/${step}/conclave/${slug}?joinMode=webinar_attendee`, {
        method: step === "rooms" ? "GET" : "POST",
        headers: { "x-sfu-secret": config.sfuSecret },
      });
      expect(response.status).toBe(200);
      return await response.json() as Record<string, unknown>;
    };
    const leadTo = (state: SfuState, slug: string, roomId: string) =>
      state.webinarLinks.set(slug, { roomChannelId: `conclave:${roomId}`, roomId, clientId: "conclave" });

    it("reserves a link's room, and nothing under the link's own name", async () => {
      const { url, state, registry } = await startPlacementApp();
      leadTo(state, "public-room", "canonical-room");

      expect(await route(url, "placements", "public-room")).toMatchObject({
        requestedRoomId: "public-room",
        roomId: "canonical-room",
        channelId: "conclave:canonical-room",
        assignment: { kind: "placement", roomId: "canonical-room" },
      });
      await expect(registry.getPlacement("conclave:canonical-room")).resolves.toMatchObject({ roomId: "canonical-room" });
      await expect(registry.getPlacement("conclave:public-room")).resolves.toBeNull();
    });

    it("answers a scheduled webinar's own room before this SFU has bound the link", async () => {
      const { url, state } = await startPlacementApp();
      const booked = await state.controlPlane.commit(createWebinar(
        { title: "Town hall", linkSlug: "town-hall", scheduledStartAt: Date.now() + 60_000 },
        { clientId: "conclave", createdBy: "host@example.com", defaultHostEmail: "host@example.com" },
      ));
      if (!booked.ok) throw Error(booked.message ?? booked.reason);
      const { roomId } = booked.value.webinar;

      expect(await route(url, "rooms", "town-hall")).toMatchObject({ roomId, owner: null, placement: null });
      expect(await route(url, "placements", "town-hall")).toMatchObject({ roomId, assignment: { roomId } });
      leadTo(state, "town-hall", "someone-elses-room");
      expect(await route(url, "rooms", "town-hall")).toMatchObject({ roomId, placement: { roomId } });
    });

    it("follows the link although a meeting has the same code", async () => {
      const { url, state } = await startPlacementApp();
      leadTo(state, "public-room", "canonical-room");
      expect((await reserve(url, "public-room")).status).toBe(200);

      expect(await route(url, "rooms", "public-room")).toMatchObject({ roomId: "canonical-room", placement: null });
      expect(await route(url, "placements", "public-room")).toMatchObject({ roomId: "canonical-room" });
    });
  });

  it("places a meeting in the room it asked for, also when a webinar link has that code", async () => {
    const { url, state, registry } = await startPlacementApp();
    state.webinarLinks.set("public-room", {
      roomChannelId: "conclave:canonical-room",
      roomId: "canonical-room",
      clientId: "conclave",
    });

    expect(await (await reserve(url, "public-room")).json()).toMatchObject({ roomId: "public-room" });
    await expect(registry.getPlacement("conclave:canonical-room")).resolves.toBeNull();
  });
});
