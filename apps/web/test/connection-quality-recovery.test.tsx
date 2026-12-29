// @vitest-environment happy-dom
import { act, type MutableRefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useConnectionQuality } from "../src/app/hooks/useConnectionQuality";
import { useMeetMediaSettings } from "../src/app/hooks/useMeetMediaSettings";
import { MEDIA_QUALITY_SETTINGS_STORAGE_KEY } from "../src/app/lib/media-quality-settings";
import type { Transport, VideoQuality } from "../src/app/lib/types";

let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  window.localStorage.removeItem(MEDIA_QUALITY_SETTINGS_STORAGE_KEY);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const browserHint = { effectiveType: "3g", downlink: 1.3, rtt: 1100, saveData: false };

const mount = async (
  connection?: typeof browserHint,
  direction: "receive" | "publish" = "receive",
) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("navigator", { connection });
  vi.useFakeTimers();
  const consumerTransportRef: MutableRefObject<Transport | null> = { current: null };
  const producerTransportRef: MutableRefObject<Transport | null> = { current: null };
  const host = document.createElement("div");
  root = createRoot(host);

  function CallQuality() {
    const stats = useConnectionQuality({
      consumerTransportRef,
      producerTransportRef,
      enabled: true,
    });
    const [quality, isEmergency] =
      direction === "receive"
        ? [stats.receiveAdaptationQuality, stats.receiveEmergencyMode]
        : [stats.publishAdaptationQuality, stats.publishEmergencyMode];
    return (
      <output>
        {stats.quality}/{stats.emergencyMode ? "emergency" : "normal"}{" "}
        {quality}/{isEmergency ? "emergency" : "normal"}
      </output>
    );
  }

  await act(async () => root?.render(<CallQuality />));
  let packetsLost = 0;
  let packetsReceived = 0;
  let bytesReceived = 0;
  let framesDecoded = 0;
  const getStats = vi.fn<Transport["getStats"]>();
  const transport = { closed: false, getStats } as unknown as Transport;
  const sample = async ({
    rttMs,
    jitterMs,
    packets,
    lost,
    bytes,
    frames,
  }: {
    rttMs: number;
    jitterMs: number;
    packets: number;
    lost: number;
    bytes: number;
    frames: number;
  }) => {
    packetsLost += lost;
    packetsReceived += packets;
    bytesReceived += bytes;
    framesDecoded += frames;
    getStats.mockResolvedValue(
      new Map([
        ["pair", {
          type: "candidate-pair",
          nominated: true,
          state: "succeeded",
          currentRoundTripTime: rttMs / 1000,
        }],
        ["video", {
          type: direction === "receive" ? "inbound-rtp" : "remote-inbound-rtp",
          kind: "video",
          jitter: jitterMs / 1000,
          packetsReceived,
          packetsLost,
          bytesReceived,
          framesDecoded,
        }],
      ]),
    );
    (direction === "receive" ? consumerTransportRef : producerTransportRef).current = transport;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
  };
  return { sample, quality: () => host.textContent };
};

const weak = { rttMs: 1085, jitterMs: 23, packets: 80, lost: 22, bytes: 16_000, frames: 6 };
const recovered = { rttMs: 2, jitterMs: 1, packets: 345, lost: 0, bytes: 240_000, frames: 55 };

it("recovers call quality while Chrome's HTTP estimate stays at 3g", async () => {
  const call = await mount({ ...browserHint });
  expect(call.quality()).toBe("poor/emergency poor/normal");
  await call.sample(weak);
  expect(call.quality()).toBe("poor/emergency poor/normal");
  await call.sample(weak);
  await call.sample(weak);
  expect(call.quality()).toBe("poor/emergency poor/emergency");

  for (let i = 0; i < 4; i++) {
    await call.sample(recovered);
  }
  expect(call.quality()).toBe("good/normal good/normal");
  await call.sample(recovered);
  expect(call.quality()).toBe("good/normal good/normal");
});

it.each(["receive", "publish"] as const)(
  "clears browser-only %s emergency when its stats are healthy",
  async (direction) => {
    const call = await mount({ ...browserHint, downlink: 0.25 }, direction);
    expect(call.quality()).toBe("poor/emergency poor/emergency");

    await call.sample(recovered);
    expect(call.quality()).toBe("good/normal good/normal");
  },
);

it.each(["receive", "publish"] as const)(
  "stays in %s emergency while a weak link has not shown its loss yet",
  async (direction) => {
    const call = await mount({ ...browserHint, effectiveType: "slow-2g", downlink: 0.25 }, direction);
    for (let i = 0; i < 4; i++) {
      await call.sample(weak);
      expect(call.quality()).toBe("poor/emergency poor/emergency");
    }
  },
);

it("keeps data saver enabled on a healthy call", async () => {
  const call = await mount({ ...browserHint, saveData: true });
  await call.sample(recovered);
  await call.sample(recovered);
  expect(call.quality()).toBe("poor/normal poor/normal");
});

it("keeps WebRTC-driven adaptation when the browser has no network hint", async () => {
  const call = await mount();
  expect(call.quality()).toBe("unknown/normal unknown/normal");
  await call.sample(weak);
  await call.sample(weak);
  await call.sample(weak);
  expect(call.quality()).toBe("poor/emergency poor/emergency");

  for (let i = 0; i < 4; i++) {
    await call.sample(recovered);
  }
  expect(call.quality()).toBe("good/normal good/normal");
});

it.each([
  ["stale browser estimate", { connection: { ...browserHint } }],
  ["iPhone without Network Information", { userAgent: "iPhone" }],
  ["Firefox on Android without Network Information", { userAgent: "Android Mobile Firefox" }],
])("uses the selected in-call camera quality with %s", async (_, navigator) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("navigator", navigator);
  const videoQualityRef: MutableRefObject<VideoQuality> = { current: "standard" };
  const host = document.createElement("div");
  root = createRoot(host);

  function CameraSettings({ prejoin }: { prejoin: boolean }) {
    const { videoQuality, setMediaQualitySettings } = useMeetMediaSettings({
      videoQualityRef,
      allowNetworkAutoDowngrade: prejoin,
    });
    return (
      <button
        onClick={() =>
          setMediaQualitySettings((settings) => ({
            ...settings,
            camera: { ...settings.camera, preset: "high-definition" },
          }))
        }
      >
        {videoQuality}
      </button>
    );
  }

  await act(async () => root?.render(<CameraSettings prejoin />));
  expect(host.textContent).toBe("low");
  await act(async () => root?.render(<CameraSettings prejoin={false} />));
  await act(async () => host.querySelector("button")?.click());
  expect(host.textContent).toBe("standard");
});
