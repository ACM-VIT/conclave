"use client";

import { useCallback, useState } from "react";

interface PresentInsteadOptions {
  presenterId: string | null;
  toggleScreenShare: (takeOverFrom?: string) => Promise<void>;
}

export function usePresentInstead({ presenterId, toggleScreenShare }: PresentInsteadOptions) {
  const [askedAbout, setAskedAbout] = useState<string | null>(null);
  if (askedAbout && askedAbout !== presenterId) setAskedAbout(null);

  const shareScreen = useCallback(() => {
    if (presenterId) setAskedAbout(presenterId);
    else void toggleScreenShare();
  }, [presenterId, toggleScreenShare]);

  const answer = useCallback(
    (presentInstead: boolean) => {
      setAskedAbout(null);
      if (presentInstead && presenterId) void toggleScreenShare(presenterId);
    },
    [presenterId, toggleScreenShare],
  );

  return { isAsking: askedAbout !== null && askedAbout === presenterId, shareScreen, answer };
}
