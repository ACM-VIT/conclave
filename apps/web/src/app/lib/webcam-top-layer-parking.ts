import { webcamTopLayerDemandSchema } from "@conclave/meeting-core/webcam-top-layer-demand";

export const TOP_LAYER_RESTORE_RETRY_MS = 1_000;

type DemandSocket = {
  on: (event: string, listener: (payload: unknown) => void) => unknown;
  off: (event: string, listener: (payload: unknown) => void) => unknown;
};

export const followWebcamTopLayerDemand = <Producer extends { id: string }>({
  roomId,
  socket,
  getProducer,
  setParked,
}: {
  roomId: string;
  socket: DemandSocket;
  getProducer: () => Producer | null;
  setParked: (producer: Producer, parked: boolean) => Promise<void>;
}): (() => void) => {
  let parked: { producer: Producer; expiry: ReturnType<typeof setTimeout> } | null =
    null;

  const restore = (producer: Producer) => {
    setParked(producer, false).catch((error) => {
      console.warn("[Meets] Webcam top layer restore failed:", error);
      setTimeout(() => {
        if (parked?.producer !== producer) restore(producer);
      }, TOP_LAYER_RESTORE_RETRY_MS);
    });
  };

  const release = () => {
    if (!parked) return;
    const { producer, expiry } = parked;
    parked = null;
    clearTimeout(expiry);
    restore(producer);
  };

  const park = (producer: Producer, validForMs: number) => {
    if (parked && parked.producer !== producer) release();
    if (parked) clearTimeout(parked.expiry);
    parked = { producer, expiry: setTimeout(release, validForMs) };
    setParked(producer, true).catch((error) => {
      console.warn("[Meets] Webcam top layer parking failed:", error);
    });
  };

  const handleDemand = (payload: unknown) => {
    const demand = webcamTopLayerDemandSchema.safeParse(payload);
    if (!demand.success || demand.data.roomId !== roomId) return;
    const producer = getProducer();
    if (!producer || producer.id !== demand.data.producerId) return;
    if (demand.data.wanted) release();
    else park(producer, demand.data.validForMs);
  };

  socket.on("webcamTopLayerDemand", handleDemand);
  socket.on("disconnect", release);
  return () => {
    socket.off("webcamTopLayerDemand", handleDemand);
    socket.off("disconnect", release);
    release();
  };
};
