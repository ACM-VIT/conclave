"use client";

import { Loader2, RefreshCw, WifiOff } from "lucide-react";
import { isInTransit } from "../lib/knocking";
import type { ConnectionState } from "../lib/types";
import InCallNotice from "./InCallNotice";
import InCallNoticeCard from "./InCallNoticeCard";

interface ConnectionBannerProps {
  state: ConnectionState;
  isOffline?: boolean;
  serverRestartNotice?: string | null;
}

export default function ConnectionBanner({
  state,
  isOffline = false,
  serverRestartNotice = null,
}: ConnectionBannerProps) {
  const hasLostCall = state === "disconnected" || state === "error";
  const show = isOffline || hasLostCall || isInTransit(state) || Boolean(serverRestartNotice);

  return (
    <InCallNotice show={show}>
      {isOffline ? (
        <InCallNoticeCard tone="warning" icon={WifiOff} title="You’re offline" />
      ) : hasLostCall ? (
        <InCallNoticeCard
          tone="error"
          icon={RefreshCw}
          title="Lost connection to the call"
          actionLabel="Refresh"
          onAction={() => window.location.reload()}
        />
      ) : (
        <InCallNoticeCard
          tone="warning"
          icon={Loader2}
          spinIcon
          title={serverRestartNotice || "Reconnecting…"}
        />
      )}
    </InCallNotice>
  );
}
