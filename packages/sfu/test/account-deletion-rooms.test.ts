import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import type { Router, Worker } from "mediasoup/types";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Admin } from "../config/classes/Admin.js";
import { config } from "../config/config.js";
import { drainAccountCleanup } from "../server/accountCleanup.js";
import { createMemoryBackend } from "../server/controlPlane/backends/memory.js";
import { controlPlaneStore, type ControlPlaneStore } from "../server/controlPlane/store.js";
import { createSfuApp } from "../server/http/createApp.js";
import { createFileRoomRecoveryStore, createMemoryRoomRecoveryStore, type RoomRecoveryStore } from "../server/roomRecoveryLedger.js";
import { LocalRoomRegistry } from "../server/roomRegistry.js";
import type { SfuAuthPayload } from "../server/socket/auth.js";
import { createConnectionContext } from "../server/socket/context.js";
import { registerDisconnectHandlers } from "../server/socket/handlers/disconnectHandlers.js";
import { registerJoinRoomHandler } from "../server/socket/handlers/joinRoom.js";
import { createSfuState, type SfuState } from "../server/state.js";

const CODE = "abc-mnop-xyz";
const ANA = "ana@example.com";
const io = {
  to: () => ({ emit: vi.fn() }),
  in: () => ({ disconnectSockets: vi.fn() }),
} as unknown as SocketIOServer;

let directory: string;
let recovery: RoomRecoveryStore;
let schedule: ControlPlaneStore;
let servers: Server[];

const startSfu = (): SfuState => {
  const state = createSfuState({
    roomRegistry: new LocalRoomRegistry({ instanceId: "sfu", instanceUrl: "http://localhost", ttlMs: 45_000 }),
    roomRecoveryStore: recovery,
    controlPlane: schedule,
  });
  const router = { closed: false, rtpCapabilities: { codecs: [], headerExtensions: [] }, close: vi.fn() } as unknown as Router;
  state.workers = [{ pid: 1, closed: false, createRouter: vi.fn(async () => router) } as unknown as Worker];
  return state;
};

const person = (email: string, claims: Partial<SfuAuthPayload> = {}): SfuAuthPayload => ({
  userId: email, email, clientId: "conclave", sessionId: email, allowRoomCreation: true, ...claims,
});

const join = async (state: SfuState, user: SfuAuthPayload) => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const socket = {
    id: `${user.clientId}-${user.userId}`, data: { user }, connected: true,
    on: (event: string, handler: (...args: unknown[]) => unknown) => handlers.set(event, handler),
    emit: vi.fn(), disconnect: vi.fn(), join: vi.fn(), leave: vi.fn(), to: () => ({ emit: vi.fn() }),
  };
  const context = createConnectionContext(io, socket as unknown as Socket, state);
  registerJoinRoomHandler(context);
  registerDisconnectHandlers(context);
  const ack = vi.fn();
  await handlers.get("joinRoom")!({ roomId: CODE, sessionId: user.sessionId }, ack);
  expect(ack).toHaveBeenCalledWith(expect.objectContaining({ status: "joined" }));
  return {
    isHost: () => context.currentClient instanceof Admin,
    leave: async () => {
      socket.connected = false;
      await handlers.get("disconnect")!("client namespace disconnect");
    },
  };
};

const roomOf = (state: SfuState, clientId = "conclave") => state.rooms.get(`${clientId}:${CODE}`);
const meetingEnds = async (state: SfuState, ...people: { leave: () => Promise<void> }[]) => {
  for (const { leave } of people) await leave();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(state.rooms.size).toBe(0);
};

const deleteAccount = async (state: SfuState, email: string) => {
  const server = createServer(createSfuApp({ state, config, getIo: () => null }));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server unavailable");
  return (await fetch(`http://127.0.0.1:${address.port}/account/delete`, {
    method: "POST", headers: { "x-sfu-secret": config.sfuSecret, "x-user-email": email },
  })).status;
};

const ownerWhenReopened = async (state: SfuState, clientId = "conclave") => {
  const opener = await join(state, person("guest@example.com", { clientId }));
  const owner = roomOf(state, clientId)?.ownerEmail;
  await meetingEnds(state, opener);
  return owner;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-23T09:00:00Z"));
  directory = mkdtempSync(joinPath(tmpdir(), "deleted-owner-"));
  schedule = controlPlaneStore(createMemoryBackend());
  servers = [];
});

afterEach(async () => {
  for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe.each([
  ["memory", () => createMemoryRoomRecoveryStore()],
  ["files", () => createFileRoomRecoveryStore(directory)],
])("codes of a deleted account, with records in %s", (_, open) => {
  beforeEach(() => { recovery = open(); });

  it("are given up in this deployment's tenant and kept in another", async () => {
    const state = startSfu();
    await meetingEnds(
      state,
      await join(state, person(ANA, { createsCode: true })),
      await join(state, person(ANA, { createsCode: true, clientId: "acme" })),
    );
    expect(await deleteAccount(state, ANA)).toBe(200);
    const restarted = startSfu();
    expect(await ownerWhenReopened(restarted)).toBeNull();
    expect(await ownerWhenReopened(restarted, "acme")).toBe(ANA);
  });

  it("stay with the tenant they are in when the account is deleted during its calls", async () => {
    const state = startSfu();
    const calls = [
      await join(state, person(ANA, { createsCode: true })),
      await join(state, person(ANA, { createsCode: true, clientId: "acme" })),
    ];
    expect(await deleteAccount(state, ANA)).toBe(200);
    await meetingEnds(state, ...calls);
    const restarted = startSfu();
    expect(await ownerWhenReopened(restarted)).toBeNull();
    expect(await ownerWhenReopened(restarted, "acme")).toBe(ANA);
  });

  it("are given up in the tenant of the deletion even when the SFU comes back serving another", async () => {
    const state = startSfu();
    await meetingEnds(
      state,
      await join(state, person(ANA, { createsCode: true, clientId: "acme" })),
      await join(state, person(ANA, { createsCode: true, clientId: "other" })),
    );
    vi.stubEnv("SFU_CLIENT_ID", "acme");
    vi.spyOn(state.roomRecovery, "forgetOwner").mockRejectedValue(new Error("Disk full"));
    expect(await deleteAccount(state, ANA)).toBe(503);
    vi.stubEnv("SFU_CLIENT_ID", "other");
    const restarted = startSfu();
    vi.setSystemTime(Date.now() + 3_600_000);
    await drainAccountCleanup(restarted);
    expect(await ownerWhenReopened(restarted, "acme")).toBeNull();
    expect(await ownerWhenReopened(restarted, "other")).toBe(ANA);
  });

  it.each([
    ["the same person after signing in again", ANA],
    ["someone else", "ben@example.com"],
  ])("belong to %s who creates the next meeting there", async (_who, creator) => {
    const state = startSfu();
    await meetingEnds(state, await join(state, person(ANA, { createsCode: true })));
    expect(await deleteAccount(state, ANA)).toBe(200);

    await meetingEnds(state, await join(state, person(creator, { createsCode: true })));
    const restarted = startSfu();
    const opener = await join(restarted, person("guest@example.com"));
    expect(roomOf(restarted)?.ownerEmail).toBe(creator);
    const back = await join(restarted, person(creator));
    expect([back.isHost(), opener.isHost()]).toEqual([true, false]);
  });

  it("are nobody's once someone opens them without creating a meeting, like a new code", async () => {
    const state = startSfu();
    await meetingEnds(state, await join(state, person(ANA, { createsCode: true })));
    expect(await deleteAccount(state, ANA)).toBe(200);
    expect(await ownerWhenReopened(state)).toBeNull();
    await join(state, person("ben@example.com", { createsCode: true }));
    expect(roomOf(state)?.ownerEmail).toBeNull();
  });
});
