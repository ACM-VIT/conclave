"use client";

import { useCallback, useState } from "react";

interface PresentInsteadOptions {
  presenterId: string | null;
  isBlocked: boolean;
  toggleScreenShare: (takeOverFrom?: string) => Promise<void>;
}

export function usePresentInstead({ presenterId, isBlocked, toggleScreenShare }: PresentInsteadOptions) {
  const [askedAbout, setAskedAbout] = useState<string | null>(null);
  if (askedAbout && (isBlocked || askedAbout !== presenterId)) setAskedAbout(null);

  const shareScreen = useCallback(() => {
    if (isBlocked) return;
    if (presenterId) setAskedAbout(presenterId);
    else void toggleScreenShare();
  }, [isBlocked, presenterId, toggleScreenShare]);

  const answer = useCallback(
    (presentInstead: boolean) => {
      setAskedAbout(null);
      if (presentInstead && presenterId) void toggleScreenShare(presenterId);
    },
    [presenterId, toggleScreenShare],
  );

  return { isAsking: askedAbout !== null && !isBlocked && askedAbout === presenterId, shareScreen, answer };
}
