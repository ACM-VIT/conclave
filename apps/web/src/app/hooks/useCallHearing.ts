"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Socket } from "socket.io-client";
import {
  askLine,
  askLineAfterWaking,
  HEARING_TICK_MS,
  hearLine,
  isCutOff,
  listenToPath,
  readPathCounters,
  shouldAskLine,
  shouldGiveUpLine,
  WAKE_GAP_MS,
  type CallHearing,
  type PathHearing,
} from "../lib/call-hearing";
import type { MediaDirection } from "../lib/media-path-recovery";
import type { Transport } from "../lib/types";

type CallHearingOptions = {
  producerTransportRef: RefObject<Transport | null>;
  consumerTransportRef: RefObject<Transport | null>;
  socketRef: RefObject<Socket | null>;
  isInCall: () => boolean;
  isRebuilding: () => boolean;
  onSilentPath: (direction: MediaDirection, transport: Transport) => void;
  onLineLost: (socket: Socket) => void;
  onPathHeardAgain: () => void;
  onWake: () => void;
};

export function useCallHearing(options: CallHearingOptions) {
  const { producerTransportRef, consumerTransportRef, socketRef } = options;
  const [isCallCutOff, setIsCallCutOff] = useState(false);
  const lineRef = useRef(hearLine(0));
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const listenToLine = useCallback((socket: Socket) => {
    const heard = () => {
      lineRef.current = hearLine(Date.now());
    };
    heard();
    socket.io.on("ping", heard);
    socket.io.on("packet", heard);
  }, []);

  const noteLineQuestion = useCallback(() => {
    lineRef.current = askLine(lineRef.current, Date.now());
  }, []);

  useEffect(() => {
    const transportRefs = {
      producer: producerTransportRef,
      consumer: consumerTransportRef,
    } as const;
    const directions = ["producer", "consumer"] as const;
    const paths: Record<MediaDirection, PathHearing | null> = {
      producer: null,
      consumer: null,
    };
    let tickedAt = Date.now();
    let isReading = false;

    const readPath = async (direction: MediaDirection) => {
      const ref = transportRefs[direction];
      const transport = ref.current;
      if (!transport || transport.closed || transport.connectionState === "new") {
        if (!optionsRef.current.isRebuilding()) paths[direction] = null;
        return;
      }
      const stats = await transport.getStats().catch(() => null);
      if (!stats || ref.current !== transport) return;
      const before = paths[direction];
      const after = listenToPath(before, {
        transportId: transport.id,
        at: Date.now(),
        counters: readPathCounters(stats.values()),
        connectionState: transport.connectionState,
      });
      paths[direction] = after;
      if (before?.isSilent && !after.isSilent) {
        optionsRef.current.onPathHeardAgain();
      }
    };

    const listen = async () => {
      if (!optionsRef.current.isInCall()) {
        paths.producer = null;
        paths.consumer = null;
        setIsCallCutOff(false);
        return;
      }
      await Promise.all(directions.map(readPath));
      const { isInCall, isRebuilding, onSilentPath, onLineLost } = optionsRef.current;
      if (!isInCall()) return;

      const now = Date.now();
      const hearing = (): CallHearing => ({
        paths: directions.flatMap((direction) => paths[direction] ?? []),
        line: lineRef.current,
      });
      const socket = socketRef.current;
      setIsCallCutOff(isCutOff(hearing(), now));
      if (!socket?.connected) return;
      if (shouldGiveUpLine(hearing(), now)) {
        onLineLost(socket);
        return;
      }
      if (isRebuilding()) return;

      for (const direction of directions) {
        const path = paths[direction];
        const transport = transportRefs[direction].current;
        if (transport && path?.isSilent && path.wasOpen && path.transportId === transport.id) {
          onSilentPath(direction, transport);
        }
      }
      if (shouldAskLine(hearing(), now)) {
        noteLineQuestion();
        socket.emit("getProducers", () => {});
      }
    };

    const wakeUp = (now: number) => {
      lineRef.current = hearLine(now);
      if (!optionsRef.current.isInCall()) return;
      if (socketRef.current?.connected) lineRef.current = askLineAfterWaking(now);
      optionsRef.current.onWake();
    };

    const interval = window.setInterval(() => {
      const now = Date.now();
      const gap = now - tickedAt;
      tickedAt = now;
      if (gap >= WAKE_GAP_MS) wakeUp(now);
      if (isReading) return;
      isReading = true;
      void listen().finally(() => {
        isReading = false;
      });
    }, HEARING_TICK_MS);
    return () => window.clearInterval(interval);
  }, [producerTransportRef, consumerTransportRef, socketRef, noteLineQuestion]);

  return { isCallCutOff, listenToLine, noteLineQuestion };
}
