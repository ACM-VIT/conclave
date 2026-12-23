import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Env } from "../transcript-worker/src/types";
import { TranscriptRoom } from "../transcript-worker/src/room";

vi.mock("@conclave/ai/room-server", async (original) => ({
  ...(await original<object>()),
  fetchRoomAiEnvironment: vi.fn(),
}));

const hour = 3_600_000;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it.each([
  ["takeover_needed", "global", "v1"],
  ["takeover_needed", "global", "v2"],
  ["live", "controller", "v1"],
  ["live", "global", "v2"],
])("expires %s notes with a %s key across restarts on %s", async (status, keySource, id) => {
  const start = Date.now();
  const store = new Map<string, unknown>([["snapshot", {
    session: {
      status, keySource, roomId: "room", updatedAt: start, startedAt: start,
      transcriptModel: "gpt-live-transcribe", qaModel: "gpt-6.1-sol", controller: null,
      error: status === "live" ? null : "Transcript controller disconnected.",
    },
    segments: [{ id: "1", text: "private", sequence: 1, startMs: 0, isFinal: true }],
    sequence: 1,
    serviceVersion: { id: "v1", tag: "", timestamp: "" },
  }]]);
  const setAlarm = vi.fn();
  const restart = () => new TranscriptRoom({
    storage: {
      get: async (key: string) => structuredClone(store.get(key)),
      put: async (key: string, value: unknown) => store.set(key, structuredClone(value)),
      delete: async (key: string) => store.delete(key),
      setAlarm,
    },
    waitUntil: vi.fn(),
  } as unknown as DurableObjectState, { CF_VERSION_METADATA: { id, tag: "", timestamp: "" } } as Env);

  vi.setSystemTime(start + hour / 3);
  await restart().alarm();
  expect(store.has("snapshot")).toBe(true);
  expect(setAlarm).toHaveBeenLastCalledWith(start + 6 * hour);
  vi.setSystemTime(start + 6 * hour);
  await restart().alarm();
  expect(store.has("snapshot")).toBe(false);
});
