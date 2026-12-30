"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomAiController } from "./useRoomAi";

export type VoiceKey = { apiKey: string; remember: boolean };

export function useSharedVoiceStart(
  controller: RoomAiController,
  scope: string,
  confirm: (signal: AbortSignal) => Promise<boolean>,
  onReady: (key: VoiceKey | null) => void,
) {
  const attemptRef = useRef(new AbortController());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useCallback(() => {
    attemptRef.current.abort();
    setPending(false);
    setError(null);
  }, []);
  useEffect(() => {
    cancel();
    return () => attemptRef.current.abort();
  }, [scope, cancel]);
  const start = useCallback(
    async (key: VoiceKey | null) => {
      cancel();
      const attempt = new AbortController();
      attemptRef.current = attempt;
      if (!(await confirm(attempt.signal)) || attempt.signal.aborted) return;
      if (key) {
        setPending(true);
        let failure: string | null;
        try {
          failure = await controller.configure("openai", key.apiKey, null);
        } catch {
          failure = "Could not share the room key. Try again.";
        }
        if (attempt.signal.aborted) return;
        setPending(false);
        if (failure) {
          setError(failure);
          return;
        }
      }
      onReady(key);
    },
    [cancel, confirm, controller, onReady],
  );
  return { start, cancel, pending, error };
}
