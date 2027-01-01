import { useCallback, useEffect, useState } from "react";
import {
  clearRejoinIntent,
  readRejoinIntent,
  type RejoinIntent,
  type RejoinTarget,
} from "../lib/rejoin-intent";

export function useRejoinIntent(
  target: RejoinTarget,
  personId: string | null | undefined,
): { intent: RejoinIntent | null; isPersonKnown: boolean; drop: () => void } {
  const [intent, setIntent] = useState(() =>
    typeof window === "undefined" ? null : readRejoinIntent(target),
  );
  useEffect(() => clearRejoinIntent(), []);
  const drop = useCallback(() => setIntent(null), []);
  const isPersonKnown = personId !== undefined;
  if (intent && isPersonKnown && intent.personId !== personId) setIntent(null);
  return { intent, isPersonKnown, drop };
}
