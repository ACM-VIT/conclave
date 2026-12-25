"use client";

import { useEffect } from "react";
import type { Producer } from "mediasoup-client/types";
import type { Socket } from "socket.io-client";
import { setWebcamTopLayerParked } from "../lib/webcam-codec";
import { followWebcamTopLayerDemand } from "../lib/webcam-top-layer-parking";

type UseWebcamTopLayerDemandOptions = {
  enabled: boolean;
  roomId: string | null;
  socket: Socket | null;
  videoProducerRef: React.RefObject<Producer | null>;
};

export function useWebcamTopLayerDemand({
  enabled,
  roomId,
  socket,
  videoProducerRef,
}: UseWebcamTopLayerDemandOptions): void {
  useEffect(() => {
    if (!enabled || !roomId || !socket) return;
    return followWebcamTopLayerDemand({
      roomId,
      socket,
      getProducer: () => videoProducerRef.current,
      setParked: setWebcamTopLayerParked,
    });
  }, [enabled, roomId, socket, videoProducerRef]);
}
