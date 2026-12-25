import { createClient } from "redis";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRedisBackend } from "../server/controlPlane/backends/redis.js";
import { StoreUnavailableError } from "../server/controlPlane/model.js";
import { controlPlaneStore, type ControlPlaneStore } from "../server/controlPlane/store.js";
import {
  createWebinar,
  recordWebinarJoin,
  webinarById,
  webinarScheduleBySlug,
} from "../server/controlPlane/webinarCommands.js";
import { hasRedis, startRedis, type RedisServer } from "./support/redisServer.js";

const PATIENT = { requestDeadlineMs: 60_000, contentionLimitMs: 60_000 };
const RACES_LOST = 40;

let redis: RedisServer | null = null;
let prefix = "";
const opened: ControlPlaneStore[] = [];

const open = async (options: { requestDeadlineMs?: number; contentionLimitMs?: number } = PATIENT) => {
  const backend = await createRedisBackend({ redisUrl: redis!.url, keyPrefix: prefix, ...options });
  const store = controlPlaneStore(backend);
  opened.push(store);
  const send = backend.client.sendCommand.bind(backend.client);
  let scripts = 0;
  let beforeScript: (args: readonly unknown[]) => Promise<void> | void = () => {};
  vi.spyOn(backend.client, "sendCommand").mockImplementation((async (args: string[]) => {
    if (args[0] === "EVAL") {
      scripts += 1;
      await beforeScript(args);
    }
    return send(args);
  }) as typeof backend.client.sendCommand);
  return {
    store,
    scripts: () => scripts,
    onScript: (hook: typeof beforeScript) => {
      beforeScript = hook;
    },
  };
};

const schedule = async (store: ControlPlaneStore, linkSlug: string): Promise<string> => {
  const made = await store.commit(
    createWebinar(
      { title: "Launch", scheduledStartAt: Date.now() - 60_000, linkSlug },
      { clientId: "conclave", createdBy: "host", defaultHostEmail: "host@example.test" },
    ),
  );
  if (!made.ok) throw new Error(made.message);
  return made.value.webinar.id;
};

const joinsStored = async (store: ControlPlaneStore, id: string) => (await store.read(webinarById(id)))?.totalJoinCount;

beforeAll(async () => {
  if (hasRedis) redis = await startRedis(7420);
});

afterAll(() => {
  redis?.stop();
});

beforeEach(() => {
  prefix = `join-count:${Date.now()}:${Math.random()}`;
  for (const method of ["log", "info", "warn", "debug"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(async () => {
  for (const store of opened.splice(0)) await store.close();
  vi.restoreAllMocks();
});

describe.skipIf(!hasRedis)("ADR 0058: counting joins of one webinar on Redis", () => {
  it("commits 200 joins at once on one SFU one after another, with no attempt wasted", async () => {
    const { store, scripts } = await open();
    const id = await schedule(store, "launch");
    const before = scripts();
    const results = await Promise.all(Array.from({ length: 200 }, (_, index) => store.commit(recordWebinarJoin(id, index))));
    expect(results.filter((result) => !result.ok)).toEqual([]);
    expect(scripts() - before).toBe(200);
    expect(new Set(results.map((result) => result.ok && result.rev)).size).toBe(200);
    expect(await store.read(webinarById(id))).toMatchObject({ totalJoinCount: 200, peakAttendeeCount: 199 });
  });

  it("keeps trying a join that loses 40 races in a row to another SFU", async () => {
    const rival = await open();
    const { store, onScript } = await open();
    const id = await schedule(store, "launch");
    let rivals = 0;
    onScript(async () => {
      if (rivals === RACES_LOST) return;
      rivals += 1;
      await rival.store.commit(recordWebinarJoin(id, 0));
    });
    expect((await store.commit(recordWebinarJoin(id, 0))).ok).toBe(true);
    expect(rivals).toBe(RACES_LOST);
    expect(await joinsStored(rival.store, id)).toBe(rivals + 1);
  });

  it("answers a read of the webinar after 40 joins in a row landed while it read", async () => {
    const rival = await open();
    const { store, onScript } = await open();
    const id = await schedule(rival.store, "launch");
    let rivals = 0;
    onScript(async () => {
      if (rivals === RACES_LOST) return;
      rivals += 1;
      await rival.store.commit(recordWebinarJoin(id, 0));
    });
    expect((await store.read(webinarScheduleBySlug("launch")))?.value.totalJoinCount).toBe(RACES_LOST);
  });

  it("refuses a join that loses every race until the time limit, and writes nothing for it", async () => {
    const rival = await open();
    const { store, onScript } = await open({ ...PATIENT, contentionLimitMs: 300 });
    const id = await schedule(rival.store, "launch");
    let rivals = 0;
    onScript(async () => {
      rivals += 1;
      await rival.store.commit(recordWebinarJoin(id, 0));
    });
    const results = await Promise.all([store.commit(recordWebinarJoin(id, 0)), store.commit(recordWebinarJoin(id, 0))]);
    expect(results).toMatchObject([
      { ok: false, reason: "conflict" },
      { ok: false, reason: "conflict" },
    ]);
    expect(await joinsStored(rival.store, id)).toBe(rivals);
  });

  it("counts the wait in line towards the time limit, so a join whose limit passed in line makes no attempt", async () => {
    const rival = await open();
    const { store, scripts, onScript } = await open({ ...PATIENT, contentionLimitMs: 100 });
    const id = await schedule(rival.store, "launch");
    onScript(async () => {
      await rival.store.commit(recordWebinarJoin(id, 0));
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    const results = await Promise.all([store.commit(recordWebinarJoin(id, 0)), store.commit(recordWebinarJoin(id, 0))]);
    expect(results.map((result) => result.ok)).toEqual([false, false]);
    expect(scripts()).toBe(1);
  });

  it("commits to another webinar while joins of a busy one wait in line", async () => {
    const { store, onScript } = await open();
    const [busy, quiet] = [await schedule(store, "busy"), await schedule(store, "quiet")];
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const waiting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    onScript((args) => {
      if (!String(args.at(-1)).includes(busy)) return;
      reached();
      return held;
    });
    let settled = 0;
    const joins = Array.from({ length: 5 }, async () => {
      const result = await store.commit(recordWebinarJoin(busy, 0));
      settled += 1;
      return result;
    });
    await waiting;
    expect((await store.commit(recordWebinarJoin(quiet, 0))).ok).toBe(true);
    expect(settled).toBe(0);
    release();
    expect((await Promise.all(joins)).every((result) => result.ok)).toBe(true);
    expect(await joinsStored(store, busy)).toBe(5);
  });

  it("answers every join in line as a storage error once Redis stops answering, and writes none of them", async () => {
    const { store: other } = await open();
    const { store } = await open({ requestDeadlineMs: 300, contentionLimitMs: 1_500 });
    const id = await schedule(other, "launch");
    const admin = createClient({ url: redis!.url });
    await admin.connect();
    try {
      await admin.sendCommand(["CLIENT", "PAUSE", "3000", "ALL"]);
      const joins = await Promise.allSettled(Array.from({ length: 20 }, () => store.commit(recordWebinarJoin(id, 0))));
      expect(joins.map((join) => join.status === "rejected" && join.reason instanceof StoreUnavailableError)).toEqual(
        Array.from({ length: 20 }, () => true),
      );
      expect(await joinsStored(other, id)).toBe(0);
    } finally {
      await admin.close();
    }
  }, 20_000);
});
