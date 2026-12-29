"use client";

import { useEffect, useRef, useState } from "react";
import type { Producer, Transport } from "mediasoup-client/types";
import {
  INITIAL_WEAK_UPLINK_CAMERA,
  NO_UPLINK_REPORTS,
  readUplinkSample,
  stepWeakUplinkCamera,
} from "../lib/weak-uplink-camera";

const CHECK_INTERVAL_MS = 1_000;

type UseWeakUplinkCameraOptions = {
  enabled: boolean;
  isCameraOff: boolean;
  producerTransportRef: React.RefObject<Transport | null>;
  videoProducerRef: React.RefObject<Producer | null>;
  onPause: () => void;
};

export function useWeakUplinkCamera({
  enabled,
  isCameraOff,
  producerTransportRef,
  videoProducerRef,
  onPause,
}: UseWeakUplinkCameraOptions): boolean {
  const stateRef = useRef(INITIAL_WEAK_UPLINK_CAMERA);
  const marksRef = useRef(NO_UPLINK_REPORTS);
  const [isHeldBack, setIsHeldBack] = useState(false);

  useEffect(() => {
    if (isCameraOff) {
      stateRef.current = INITIAL_WEAK_UPLINK_CAMERA;
      setIsHeldBack(false);
      return;
    }
    if (!enabled) return;

    let stopped = false;
    let reading = false;
    const check = async () => {
      const transport = producerTransportRef.current;
      if (reading || !transport || transport.closed) return;
      reading = true;
      try {
        const { sample, marks } = readUplinkSample(
          await transport.getStats(),
          marksRef.current,
        );
        if (stopped) return;
        marksRef.current = marks;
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
          setIsHeldBack(next.camera !== "sending");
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
  }, [enabled, isCameraOff, onPause, producerTransportRef, videoProducerRef]);

  return isHeldBack;
}
