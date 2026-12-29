"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  isHiddenSender,
  withSenderHidden,
  withSenderShown,
  type HiddenSenders,
} from "../lib/hidden-senders";

const NOBODY: HiddenSenders = new Set();

export interface HiddenSendersController {
  hiddenSenders: HiddenSenders;
  isSenderHidden: (userId: string) => boolean;
  hideMessages: (userId: string) => void;
  showMessages: (userId: string) => void;
}

export function useHiddenSenders(roomId: string): HiddenSendersController {
  const [state, setState] = useState({ roomId, hidden: NOBODY });
  if (state.roomId !== roomId) setState({ roomId, hidden: NOBODY });
  const hiddenSenders = state.roomId === roomId ? state.hidden : NOBODY;

  const latestRef = useRef(hiddenSenders);
  useEffect(() => {
    latestRef.current = hiddenSenders;
  }, [hiddenSenders]);

  const isSenderHidden = useCallback(
    (userId: string) => isHiddenSender(latestRef.current, userId),
    [],
  );
  const hideMessages = useCallback((userId: string) => {
    setState((current) => ({
      ...current,
      hidden: withSenderHidden(current.hidden, userId),
    }));
  }, []);
  const showMessages = useCallback((userId: string) => {
    setState((current) => ({
      ...current,
      hidden: withSenderShown(current.hidden, userId),
    }));
  }, []);

  return { hiddenSenders, isSenderHidden, hideMessages, showMessages };
}
