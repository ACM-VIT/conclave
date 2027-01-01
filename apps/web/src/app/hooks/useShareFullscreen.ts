"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";

const CHROME_HIDE_MS = 3500;

export interface ShareFullscreen {
  isOpen: boolean;
  isChromeHidden: boolean;
  toggle: () => void;
}

const isInUse = (controls: HTMLElement | null) =>
  Boolean(controls?.matches(":hover") || controls?.querySelector('[aria-expanded="true"]'));

export function useShareFullscreen(
  canOpen: boolean,
  controlsRef: RefObject<HTMLElement | null>,
): ShareFullscreen {
  const [isRequested, setIsRequested] = useState(false);
  const [isChromeHidden, setIsChromeHidden] = useState(false);
  const isOpen = isRequested && canOpen;

  const toggle = useCallback(() => {
    setIsRequested(!isOpen);
    if (!isOpen) {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!canOpen) setIsRequested(false);
  }, [canOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let timer = 0;
    const hideWhenIdle = () => {
      if (isInUse(controlsRef.current)) {
        timer = window.setTimeout(hideWhenIdle, CHROME_HIDE_MS);
      } else {
        setIsChromeHidden(true);
      }
    };
    const showChrome = () => {
      setIsChromeHidden(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(hideWhenIdle, CHROME_HIDE_MS);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) setIsRequested(false);
    };
    const closeWithBrowser = () => {
      if (!document.fullscreenElement) setIsRequested(false);
    };
    showChrome();
    window.addEventListener("pointermove", showChrome);
    window.addEventListener("pointerdown", showChrome);
    window.addEventListener("keydown", showChrome);
    window.addEventListener("keydown", closeOnEscape);
    document.addEventListener("fullscreenchange", closeWithBrowser);
    return () => {
      window.removeEventListener("pointermove", showChrome);
      window.removeEventListener("pointerdown", showChrome);
      window.removeEventListener("keydown", showChrome);
      window.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("fullscreenchange", closeWithBrowser);
      window.clearTimeout(timer);
      setIsChromeHidden(false);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    };
  }, [controlsRef, isOpen]);

  return { isOpen, isChromeHidden, toggle };
}
