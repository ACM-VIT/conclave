import { parseScalabilityMode } from "mediasoup";
import type { Consumer, WebRtcTransport } from "mediasoup/types";
import { Logger } from "../utilities/loggers.js";

export const DOWNLINK_CHECK_INTERVAL_MS = 500;
export const FIRST_ASK_INTERVAL_MS = 2_500;
export const MAX_ASK_INTERVAL_MS = 8_000;
export const ASK_INTERVAL_RESET_MS = 10_000;
const ESTIMATE_RELEASE_MS = 500;
const PROBE_RESULT_TIMEOUT_MS = 1_000;
const PROBE_RESULT_POLL_MS = 50;
const MIN_OUTGOING_BITRATE = 30_000;
const PROVEN_ROOM_BITRATE = 1_000_000;
const STILL_TOLERANCE = 0.01;
const LIMIT_IN_USE = 0.75;

type CameraDelivery = "none-wanted" | "complete" | "too-small" | "missing";

export const STILL_ESTIMATE_MS = {
  missing: 1_000,
  "too-small": 5_000,
};

type Shortfall = keyof typeof STILL_ESTIMATE_MS;

type StillEstimate = {
  shortfall: Shortfall;
  bitrate: number;
  sinceMs: number;
};

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

const highestSentLayer = (consumer: Consumer): number => {
  const highestStream = consumer.score.producerScores.reduce(
    (highest, score, stream) => (score > 0 ? stream : highest),
    -1,
  );
  if (consumer.type !== "svc" || highestStream < 0) return highestStream;
  const [encoding] = consumer.rtpParameters.encodings ?? [];
  return parseScalabilityMode(encoding?.scalabilityMode).spatialLayers - 1;
};

const readCameraDelivery = (cameras: Iterable<Consumer>): CameraDelivery => {
  let wantsAny = false;
  let anyArrives = false;
  let allComplete = true;
  for (const camera of cameras) {
    if (camera.paused || camera.producerPaused) continue;
    const highest = highestSentLayer(camera);
    if (highest < 0) continue;
    const wanted = Math.min(
      highest,
      camera.preferredLayers?.spatialLayer ?? highest,
    );
    const arriving = camera.currentLayers?.spatialLayer ?? -1;
    wantsAny = true;
    if (arriving >= 0) anyArrives = true;
    if (arriving < wanted) allComplete = false;
  }
  if (!wantsAny) return "none-wanted";
  if (allComplete) return "complete";
  return anyArrives ? "too-small" : "missing";
};

export const recoverStuckDownlinkEstimate = (
  transport: WebRtcTransport,
): void => {
  const cameras = new Set<Consumer>();
  let limit = 0;
  let still: StillEstimate | null = null;
  let askedAtMs = -Infinity;
  let askIntervalMs = 0;

  const isConnected = (): boolean =>
    transport.dtlsState === "connected" &&
    (transport.iceState === "connected" || transport.iceState === "completed");

  const readEstimate = async (): Promise<number> => {
    const [stats] = await transport.getStats();
    if (!stats?.availableOutgoingBitrate) {
      throw new Error("no bandwidth estimate");
    }
    return stats.availableOutgoingBitrate;
  };

  const setLimit = async (bitrate: number): Promise<void> => {
    limit = bitrate;
    await transport.setMaxOutgoingBitrate(bitrate);
  };

  const holdAt = (estimate: number): Promise<void> =>
    setLimit(Math.max(MIN_OUTGOING_BITRATE, Math.round(estimate)));

  const makeRoomAbove = (estimate: number): Promise<void> =>
    estimate >= PROVEN_ROOM_BITRATE ? setLimit(0) : holdAt(estimate * 2);

  const waitForEstimate = async (target: number): Promise<number> => {
    const deadlineMs = Date.now() + PROBE_RESULT_TIMEOUT_MS;
    let estimate = await readEstimate();
    while (estimate < target && Date.now() < deadlineMs) {
      await pause(PROBE_RESULT_POLL_MS);
      estimate = await readEstimate();
    }
    return estimate;
  };

  const askForRoom = async (stuckAt: number): Promise<void> => {
    await holdAt(stuckAt);
    await pause(ESTIMATE_RELEASE_MS);
    let estimate = await readEstimate();
    await makeRoomAbove(estimate);
    while (limit > 0) {
      const reached = await waitForEstimate(estimate * 1.8);
      if (reached < estimate * 1.2) return;
      estimate = reached;
      await makeRoomAbove(estimate);
    }
  };

  const isStuck = (
    shortfall: Shortfall,
    estimate: number,
    nowMs: number,
  ): boolean => {
    if (
      still?.shortfall !== shortfall ||
      Math.abs(estimate - still.bitrate) > still.bitrate * STILL_TOLERANCE
    ) {
      still = { shortfall, bitrate: estimate, sinceMs: nowMs };
      return false;
    }
    return nowMs - still.sinceMs >= STILL_ESTIMATE_MS[shortfall];
  };

  const takeAskTurn = (nowMs: number): boolean => {
    const quietMs = nowMs - askedAtMs;
    if (quietMs < askIntervalMs) return false;
    askIntervalMs =
      quietMs > ASK_INTERVAL_RESET_MS
        ? FIRST_ASK_INTERVAL_MS
        : Math.min(askIntervalMs * 2, MAX_ASK_INTERVAL_MS);
    askedAtMs = nowMs;
    return true;
  };

  const check = async (): Promise<void> => {
    if (!isConnected()) return;
    const delivery = readCameraDelivery(cameras);
    if (delivery === "none-wanted" || delivery === "complete") {
      still = null;
      if (delivery === "complete" && limit > 0) await setLimit(0);
      return;
    }
    const estimate = await readEstimate();
    if (limit > 0 && estimate >= limit * LIMIT_IN_USE) {
      await makeRoomAbove(estimate);
    }
    const nowMs = Date.now();
    if (!isStuck(delivery, estimate, nowMs) || !takeAskTurn(nowMs)) return;
    await askForRoom(estimate);
    still = null;
  };

  const run = async (): Promise<void> => {
    while (!transport.closed) {
      await pause(DOWNLINK_CHECK_INTERVAL_MS);
      try {
        await check();
      } catch (error) {
        if (transport.closed) return;
        Logger.debug(
          `[downlink] Check failed for transport ${transport.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  };

  transport.observer.on("newconsumer", (consumer) => {
    if (consumer.kind !== "video" || consumer.type === "simple") return;
    cameras.add(consumer);
    consumer.observer.once("close", () => cameras.delete(consumer));
  });
  void run();
};
