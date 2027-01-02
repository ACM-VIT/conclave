"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

const CHROME_HIDE_MS = 3500;

export interface ShareFullscreen {
  isOpen: boolean;
  isChromeHidden: boolean;
  toggle: () => void;
  headerRef: RefObject<HTMLDivElement | null>;
}

const hasOpenMenu = (bar: HTMLElement | null) => Boolean(bar?.querySelector('[aria-expanded="true"]'));
const hasOpenDialog = () =>
  [...document.querySelectorAll('[aria-modal="true"]')].some((dialog) => !dialog.closest("[inert]"));
const hasKeyboardFocus = (bar: HTMLElement | null) => Boolean(bar?.querySelector(":focus-visible"));

export function useShareFullscreen(
  canOpen: boolean,
  controlsRef: RefObject<HTMLElement | null>,
): ShareFullscreen {
  const headerRef = useRef<HTMLDivElement>(null);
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
    let isPointerHovering = window.matchMedia("(hover: hover)").matches;
    let isEscapeForSomethingElse = false;
    const isSomethingOpen = () =>
      hasOpenDialog() || [controlsRef, headerRef].some(({ current }) => hasOpenMenu(current));
    const isBarInUse = () =>
      isSomethingOpen() ||
      [controlsRef, headerRef].some(
        ({ current }) => hasKeyboardFocus(current) || (isPointerHovering && current?.matches(":hover")),
      );
    const hideWhenIdle = () => {
      if (isBarInUse()) timer = window.setTimeout(hideWhenIdle, CHROME_HIDE_MS);
      else setIsChromeHidden(true);
    };
    const showChrome = () => {
      setIsChromeHidden(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(hideWhenIdle, CHROME_HIDE_MS);
    };
    const onPointer = ({ pointerType }: PointerEvent) => {
      isPointerHovering = pointerType !== "touch";
      showChrome();
    };
    const onKey = ({ key }: KeyboardEvent) => {
      isEscapeForSomethingElse = key === "Escape" && isSomethingOpen();
      showChrome();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!isEscapeForSomethingElse && !document.fullscreenElement) setIsRequested(false);
    };
    const closeWithBrowser = () => {
      if (!document.fullscreenElement) setIsRequested(false);
    };
    showChrome();
    window.addEventListener("pointermove", onPointer);
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", closeOnEscape);
    document.addEventListener("fullscreenchange", closeWithBrowser);
    return () => {
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("fullscreenchange", closeWithBrowser);
      window.clearTimeout(timer);
      setIsChromeHidden(false);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    };
  }, [controlsRef, isOpen]);

  return { isOpen, isChromeHidden, toggle, headerRef };
}
