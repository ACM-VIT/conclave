"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Socket } from "socket.io-client";
import {
  askLine,
  askLineAfterWaking,
  HEARING_TICK_MS,
  hearLine,
  isCutOff,
  isWake,
  listenToPath,
  readTransport,
  shouldAskLine,
  shouldGiveUpLine,
  SILENT_PATH_REPEAT_MS,
  type CallHearing,
  type LineHearing,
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
    const isReading: Record<MediaDirection, boolean> = {
      producer: false,
      consumer: false,
    };
    const reportDueAt: Record<MediaDirection, number> = { producer: 0, consumer: 0 };
    let tickedAt = Date.now();

    const listenTo = async (direction: MediaDirection) => {
      const ref = transportRefs[direction];
      const transport = ref.current;
      if (!transport || transport.closed || transport.connectionState === "new") {
        if (!optionsRef.current.isRebuilding()) paths[direction] = null;
        return;
      }
      const counters = await readTransport(transport);
      const { isInCall, isRebuilding, onSilentPath, onPathHeardAgain } = optionsRef.current;
      if (!counters || ref.current !== transport || !isInCall()) return;
      const before = paths[direction];
      const after = listenToPath(before, {
        transportId: transport.id,
        at: Date.now(),
        counters,
        connectionState: transport.connectionState,
      });
      paths[direction] = after;
      if (!after.isSilent) {
        reportDueAt[direction] = 0;
        if (before?.isSilent) onPathHeardAgain();
        return;
      }
      const isDue = after.at >= reportDueAt[direction];
      if (!isDue || !after.wasOpen || !socketRef.current?.connected || isRebuilding()) return;
      reportDueAt[direction] = after.at + SILENT_PATH_REPEAT_MS;
      onSilentPath(direction, transport);
    };

    const askServer = (socket: Socket, line: LineHearing) => {
      lineRef.current = line;
      socket.emit("getProducers", () => {});
    };

    const judge = () => {
      const { isInCall, isRebuilding, onLineLost } = optionsRef.current;
      if (!isInCall()) return;
      const now = Date.now();
      const call: CallHearing = {
        paths: directions.flatMap((direction) => paths[direction] ?? []),
        line: lineRef.current,
      };
      setIsCallCutOff(isCutOff(call, now));
      const socket = socketRef.current;
      if (!socket?.connected) return;
      if (shouldGiveUpLine(call, now)) {
        onLineLost(socket);
      } else if (!isRebuilding() && shouldAskLine(call, now)) {
        askServer(socket, askLine(call.line, now));
      }
    };

    const listen = (direction: MediaDirection) => {
      if (isReading[direction]) return;
      isReading[direction] = true;
      void listenTo(direction).finally(() => {
        isReading[direction] = false;
        judge();
      });
    };

    const wakeUp = (now: number) => {
      lineRef.current = hearLine(now);
      if (!optionsRef.current.isInCall()) return;
      const socket = socketRef.current;
      if (socket?.connected) askServer(socket, askLineAfterWaking(now));
      optionsRef.current.onWake();
    };

    const interval = window.setInterval(() => {
      const now = Date.now();
      const gap = now - tickedAt;
      tickedAt = now;
      if (isWake(gap, document.hidden)) wakeUp(now);
      if (optionsRef.current.isInCall()) {
        directions.forEach(listen);
        return;
      }
      paths.producer = null;
      paths.consumer = null;
      setIsCallCutOff(false);
    }, HEARING_TICK_MS);
    return () => window.clearInterval(interval);
  }, [producerTransportRef, consumerTransportRef, socketRef]);

  return { isCallCutOff, listenToLine, noteLineQuestion };
}
