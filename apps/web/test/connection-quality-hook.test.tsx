// @vitest-environment happy-dom
import type { Transport } from "mediasoup-client/types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  useConnectionQuality,
  type ConnectionQualityStats,
} from "../src/app/hooks/useConnectionQuality";

let root: Root | null = null;
let stats: ConnectionQualityStats;

const mount = async (rows: (now: number) => object[]) => {
  const transport = {
    closed: false,
    getStats: async () =>
      new Map(rows(Date.now()).map((row, index) => [String(index), row])),
  } as unknown as Transport;
  const producerTransportRef = { current: transport };
  const consumerTransportRef = { current: null };
  function Call() {
    stats = useConnectionQuality({
      enabled: true,
      producerTransportRef,
      consumerTransportRef,
    });
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Call />));
};

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.useRealTimers();
});

it("judges the upload by streams that still send, not by a stopped layer's last report", async () => {
  const stoppedAt = Date.now();
  await mount((now) => [
    { type: "outbound-rtp", kind: "audio", timestamp: now, bytesSent: now },
    {
      type: "remote-inbound-rtp",
      kind: "audio",
      timestamp: now - 1_400,
      roundTripTime: 0.04,
      fractionLost: 0,
      jitter: 0.002,
    },
    {
      type: "remote-inbound-rtp",
      kind: "video",
      timestamp: stoppedAt,
      roundTripTime: 4.6,
      fractionLost: 0.9,
      jitter: 0.3,
    },
  ]);
  expect(stats.publishPacketLoss).toBe(0.9);

  await pass(8_000);
  expect(stats.publishPacketLoss).toBe(0);
  expect(stats.publishRttMs).toBeCloseTo(40);
  expect(stats.publishJitterMs).toBeCloseTo(2);
  expect(stats.publishQuality).toBe("good");
});
