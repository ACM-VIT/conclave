"use client";

import { useEffect, useState, type RefObject } from "react";
import { createEarlyConnections, type EarlyConnections } from "../lib/early-connection";
import type { AskForJoinInfo } from "../lib/join-info-request";
import { openSfuSocket } from "../lib/sfu-socket";

export function useEarlyConnections(
  getJoinInfo: AskForJoinInfo,
  sessionIdRef: RefObject<string>,
): EarlyConnections {
  const [earlyConnections] = useState(() =>
    createEarlyConnections({
      askToJoin: ({ roomId, ...join }, signal) =>
        getJoinInfo(roomId, sessionIdRef.current, { ...join, prepare: true, signal }),
      openSocket: async ({ sfuUrl, directSfuUrl, token }, signal) => {
        const { io } = await import("socket.io-client");
        return openSfuSocket({
          io,
          url: sfuUrl,
          directUrl: directSfuUrl,
          token,
          early: true,
          signal,
        });
      },
    }),
  );
  useEffect(() => () => earlyConnections.drop(), [earlyConnections]);
  return earlyConnections;
}
