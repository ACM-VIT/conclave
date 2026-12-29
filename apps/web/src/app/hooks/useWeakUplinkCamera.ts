"use client";

import { useEffect, useRef } from "react";
import type { Producer, Transport } from "mediasoup-client/types";
import {
  INITIAL_WEAK_UPLINK_CAMERA,
  NO_UPLINK_REPORTS,
  readUplinkSample,
  stepWeakUplinkCamera,
} from "../lib/weak-uplink-camera";
import type { ConnectionState } from "../lib/types";

const CHECK_INTERVAL_MS = 1_000;

type UseWeakUplinkCameraOptions = {
  connectionState: ConnectionState;
  isCameraOff: boolean;
  producerTransportRef: React.RefObject<Transport | null>;
  videoProducerRef: React.RefObject<Producer | null>;
  onPause: () => void;
  onHeldBackChange: (isHeldBack: boolean) => void;
};

export function useWeakUplinkCamera({
  connectionState,
  isCameraOff,
  producerTransportRef,
  videoProducerRef,
  onPause,
  onHeldBackChange,
}: UseWeakUplinkCameraOptions): void {
  const stateRef = useRef(INITIAL_WEAK_UPLINK_CAMERA);
  const reportsRef = useRef({ transport: null as Transport | null, marks: NO_UPLINK_REPORTS });
  const isCallOver = connectionState === "disconnected" || connectionState === "error";
  const isJoined = connectionState === "joined";

  useEffect(() => {
    if (isCameraOff || isCallOver) {
      stateRef.current = INITIAL_WEAK_UPLINK_CAMERA;
      onHeldBackChange(false);
      return;
    }
    if (!isJoined) return;

    let stopped = false;
    let reading = false;
    const check = async () => {
      const transport = producerTransportRef.current;
      if (reading || !transport || transport.closed) return;
      reading = true;
      try {
        const known = reportsRef.current;
        const { sample, marks } = readUplinkSample(
          await transport.getStats(),
          known.transport === transport ? known.marks : NO_UPLINK_REPORTS,
        );
        if (stopped) return;
        reportsRef.current = { transport, marks };
        const previous = stateRef.current;
        const next = stepWeakUplinkCamera(previous, sample, performance.now());
        stateRef.current = next;
        const camera = videoProducerRef.current;
        if (camera && !camera.closed) {
          if (next.camera === "paused" && !camera.paused) {
            camera.pause();
            onPause();
          }
          if (next.camera !== "paused" && camera.paused) camera.resume();
        }
        if (next.camera !== previous.camera) {
          console.info(`[Meets] Weak upload: camera ${next.camera}.`);
          onHeldBackChange(next.camera !== "sending");
        }
      } catch {
      } finally {
        reading = false;
      }
    };
    const interval = window.setInterval(() => void check(), CHECK_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(interval);
    };
  }, [
    isCallOver,
    isCameraOff,
    isJoined,
    onHeldBackChange,
    onPause,
    producerTransportRef,
    videoProducerRef,
  ]);
}
