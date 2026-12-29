import {
  WEBCAM_TOP_LAYER_UNWANTED_VALID_MS,
  type WebcamTopLayerDemand,
} from "@conclave/meeting-core/webcam-top-layer-demand";
import type { Consumer, Producer } from "mediasoup/types";
import {
  getProducerRtpParameters,
  isVp8SimulcastProducer,
} from "./webcamReceiverCapacityProof.js";

export const TOP_LAYER_UNWANTED_DELAY_MS = 10_000;
export const TOP_LAYER_UNWANTED_RENEW_MS = 10_000;

const MIN_PARKABLE_TOP_LAYER = 2;

export const getParkableTopLayer = (producer: Producer): number | null => {
  if (!isVp8SimulcastProducer(producer)) return null;
  const topLayer = (getProducerRtpParameters(producer).encodings?.length ?? 0) - 1;
  return topLayer >= MIN_PARKABLE_TOP_LAYER ? topLayer : null;
};

export const consumerWantsLayer = (
  consumer: Pick<Consumer, "preferredLayers">,
  layer: number,
): boolean => (consumer.preferredLayers?.spatialLayer ?? layer) >= layer;

type ProducerDemand = {
  unwantedSince: number | null;
  toldUnwantedAt: number | null;
  timer: NodeJS.Timeout | null;
};

export type WebcamTopLayerDemandTrackerOptions = {
  isTopLayerWanted: (producerId: string) => boolean | null;
  tellOwner: (
    producerId: string,
    demand: Pick<WebcamTopLayerDemand, "wanted" | "validForMs">,
  ) => void;
};

export class WebcamTopLayerDemandTracker {
  private readonly producers = new Map<string, ProducerDemand>();
  private closed = false;

  constructor(private readonly options: WebcamTopLayerDemandTrackerOptions) {}

  refresh(producerId: string): void {
    if (this.closed) return;
    const wanted = this.options.isTopLayerWanted(producerId);
    if (wanted === null) {
      this.remove(producerId);
      return;
    }
    const demand = this.producers.get(producerId) ?? {
      unwantedSince: null,
      toldUnwantedAt: null,
      timer: null,
    };
    this.producers.set(producerId, demand);
    if (wanted) {
      this.want(producerId, demand);
      return;
    }

    const now = Date.now();
    demand.unwantedSince ??= now;
    const dueAt =
      demand.toldUnwantedAt === null
        ? demand.unwantedSince + TOP_LAYER_UNWANTED_DELAY_MS
        : demand.toldUnwantedAt + TOP_LAYER_UNWANTED_RENEW_MS;
    if (now >= dueAt) {
      demand.toldUnwantedAt = now;
      this.options.tellOwner(producerId, {
        wanted: false,
        validForMs: WEBCAM_TOP_LAYER_UNWANTED_VALID_MS,
      });
      this.schedule(producerId, demand, TOP_LAYER_UNWANTED_RENEW_MS);
      return;
    }
    if (!demand.timer) this.schedule(producerId, demand, dueAt - now);
  }

  refreshAll(producerIds: readonly string[]): void {
    const current = new Set(producerIds);
    for (const producerId of [...this.producers.keys()]) {
      if (!current.has(producerId)) this.remove(producerId);
    }
    for (const producerId of current) this.refresh(producerId);
  }

  remove(producerId: string): void {
    const demand = this.producers.get(producerId);
    if (!demand) return;
    this.want(producerId, demand);
    this.producers.delete(producerId);
  }

  close(): void {
    this.closed = true;
    for (const demand of this.producers.values()) this.cancelTimer(demand);
    this.producers.clear();
  }

  private want(producerId: string, demand: ProducerDemand): void {
    this.cancelTimer(demand);
    demand.unwantedSince = null;
    if (demand.toldUnwantedAt === null) return;
    demand.toldUnwantedAt = null;
    this.options.tellOwner(producerId, {
      wanted: true,
      validForMs: WEBCAM_TOP_LAYER_UNWANTED_VALID_MS,
    });
  }

  private schedule(
    producerId: string,
    demand: ProducerDemand,
    delayMs: number,
  ): void {
    this.cancelTimer(demand);
    demand.timer = setTimeout(() => {
      demand.timer = null;
      this.refresh(producerId);
    }, delayMs);
    demand.timer.unref?.();
  }

  private cancelTimer(demand: ProducerDemand): void {
    if (demand.timer) clearTimeout(demand.timer);
    demand.timer = null;
  }
}
