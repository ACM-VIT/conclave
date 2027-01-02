"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { TipOfThisCall } from "../hooks/useOneTimeHint";

export default function OneTipPerCall({ isInCall, children }: { isInCall: boolean; children: ReactNode }) {
  const tip = useRef<string | null>(null);
  useEffect(() => {
    if (!isInCall) tip.current = null;
  }, [isInCall]);
  return <TipOfThisCall value={tip}>{children}</TipOfThisCall>;
}
