import type {
  Consumer,
  ConsumerLayers,
  Producer,
  WebRtcTransport,
} from "mediasoup/types";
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
const SENT_LAYERS_FRESH_MS = 1_000;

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

type FindProducer = (producerId: string) => Producer | null;

const highestSentStream = (camera: Consumer): number =>
  camera.score.producerScores.reduce(
    (highest, score, stream) => (score > 0 ? stream : highest),
    -1,
  );

type SentLayers = Readonly<Record<string, number>>;

const sentLayersReadings = new Map<string, Promise<SentLayers>>();

const measureSentLayers = async (
  producer: Producer,
  measuredStream: number,
): Promise<SentLayers> => {
  const encodings = producer.rtpParameters.encodings ?? [];
  const measured = encodings[measuredStream];
  const stats = await producer.getStats();
  const stream = stats
    .filter((stat) => stat.type === "inbound-rtp")
    .find(
      ({ ssrc, rid }) =>
        encodings.length === 1 ||
        ssrc === measured?.ssrc ||
        (rid !== undefined && rid === measured?.rid),
    );
  return stream?.recvBitrateByLayer ?? {};
};

const readSentLayers = (
  producer: Producer,
  measuredStream: number,
): Promise<SentLayers> => {
  const key = `${producer.id} ${measuredStream}`;
  const shared = sentLayersReadings.get(key);
  if (shared) return shared;
  const reading = measureSentLayers(producer, measuredStream);
  const forget = () => {
    if (sentLayersReadings.get(key) === reading) sentLayersReadings.delete(key);
  };
  sentLayersReadings.set(key, reading);
  reading.catch(forget);
  setTimeout(forget, SENT_LAYERS_FRESH_MS).unref();
  return reading;
};

const isMoreSentThanArrives = async (
  camera: Consumer,
  arriving: ConsumerLayers,
  findProducer: FindProducer,
): Promise<boolean> => {
  const { spatialLayer, temporalLayer = 0 } = arriving;
  const preferredSpatial = camera.preferredLayers?.spatialLayer ?? Infinity;
  const wantedSpatial =
    camera.type === "simulcast"
      ? Math.min(preferredSpatial, highestSentStream(camera))
      : preferredSpatial;
  const wantedTemporal = camera.preferredLayers?.temporalLayer ?? Infinity;
  if (camera.type === "simulcast" && spatialLayer < wantedSpatial) return true;
  if (spatialLayer >= wantedSpatial && temporalLayer >= wantedTemporal) {
    return false;
  }
  const arrivingSpatial = camera.type === "svc" ? spatialLayer : 0;
  const producer = findProducer(camera.producerId);
  if (!producer) return false;
  const sent = await readSentLayers(
    producer,
    camera.type === "simulcast" ? spatialLayer : 0,
  );
  return Object.entries(sent).some(([layer, bitrate]) => {
    const [spatial = 0, temporal = 0] = layer.split(".").map(Number);
    const isWanted = spatial <= wantedSpatial && temporal <= wantedTemporal;
    const isBetter =
      spatial > arrivingSpatial ||
      (spatial === arrivingSpatial && temporal > temporalLayer);
    const bitrateBelow = sent[`${spatial}.${temporal - 1}`] ?? 0;
    return isWanted && isBetter && bitrate > bitrateBelow;
  });
};

const readCameraDelivery = async (
  cameras: Iterable<Consumer>,
  findProducer: FindProducer,
): Promise<CameraDelivery> => {
  let wantsAny = false;
  let anyArrives = false;
  let allComplete = true;
  for (const camera of cameras) {
    if (camera.paused || camera.producerPaused) continue;
    if (highestSentStream(camera) < 0) continue;
    wantsAny = true;
    const arriving = camera.currentLayers;
    if (arriving) anyArrives = true;
    if (
      !arriving ||
      (await isMoreSentThanArrives(camera, arriving, findProducer))
    ) {
      allComplete = false;
    }
  }
  if (!wantsAny) return "none-wanted";
  if (allComplete) return "complete";
  return anyArrives ? "too-small" : "missing";
};

export const recoverStuckDownlinkEstimate = (
  transport: WebRtcTransport,
  findProducer: FindProducer,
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
    const stats = await transport.getStats();
    const estimate = stats.find((stat) => stat.type === "transport")
      ?.availableOutgoingBitrate;
    if (!estimate) throw new Error("no bandwidth estimate");
    return estimate;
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
    const delivery = await readCameraDelivery(cameras, findProducer);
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
