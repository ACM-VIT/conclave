"use client";

import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import PanelHeader from "./PanelHeader";

const FOCUSABLE =
  "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled)";

type OpenDialog = {
  element: HTMLElement;
  openedFrom: Element | null;
  focusTarget: () => HTMLElement | null | undefined;
};

const openDialogs: OpenDialog[] = [];

const focusFirst = (...targets: (Element | null | undefined)[]) => {
  for (const target of targets) {
    if (!(target instanceof HTMLElement) || !target.isConnected) continue;
    target.focus();
    if (document.activeElement === target) return;
  }
};

const closeDialog = (dialog: OpenDialog) => {
  const index = openDialogs.indexOf(dialog);
  openDialogs.splice(index, 1);
  const above = openDialogs[index];
  if (above) {
    if (above.openedFrom && dialog.element.contains(above.openedFrom)) {
      above.openedFrom = dialog.openedFrom;
    }
    return;
  }
  const below = openDialogs.at(-1);
  if (!below) {
    focusFirst(dialog.openedFrom);
  } else if (dialog.openedFrom && below.element.contains(dialog.openedFrom)) {
    focusFirst(dialog.openedFrom, below.focusTarget(), below.element);
  } else {
    focusFirst(below.focusTarget(), below.element);
  }
};

const isRadio = (element: Element): element is HTMLInputElement =>
  element instanceof HTMLInputElement && element.type === "radio";

const tabStopsIn = (dialog: HTMLElement): HTMLElement[] => {
  const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
  return focusable.filter((element) => {
    if (!isRadio(element)) return true;
    const group = focusable.filter(isRadio).filter(({ name }) => name === element.name);
    const stop =
      group.find((radio) => radio === document.activeElement) ??
      group.find((radio) => radio.checked) ??
      group[0];
    return element === stop;
  });
};

export const dialogPrimaryButtonClass =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#F95F4A] px-4 text-[14px] font-medium text-white transition-[filter] duration-150 hover:brightness-[1.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:cursor-not-allowed disabled:bg-[#232327] disabled:text-[#fafafa]/45";
export const dialogSecondaryButtonClass =
  "inline-flex h-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-4 text-[14px] font-medium text-[#fafafa] transition-colors duration-150 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";

interface MeetingDialogProps {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer: ReactNode;
  focusRef?: RefObject<HTMLElement | null>;
  refocusOn?: object;
}

export default function MeetingDialog({
  title,
  description,
  onClose,
  children,
  footer,
  focusRef,
  refocusOn,
}: MeetingDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const latestFocusRef = useRef(focusRef);
  useEffect(() => {
    onCloseRef.current = onClose;
    latestFocusRef.current = focusRef;
  }, [onClose, focusRef]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const open: OpenDialog = {
      element: dialog,
      openedFrom: document.activeElement,
      focusTarget: () => latestFocusRef.current?.current,
    };
    openDialogs.push(open);
    dialog.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (openDialogs.at(-1) !== open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const tabStops = tabStopsIn(dialog);
      const first = tabStops[0];
      const last = tabStops[tabStops.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const outside = !dialog.contains(active);
      if (event.shiftKey && (active === first || active === dialog || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      closeDialog(open);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (openDialogs.at(-1)?.element === dialog) {
      focusFirst(focusRef?.current, refocusOn && dialog);
    }
  }, [focusRef, refocusOn]);

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 px-4 py-4"
      style={{ fontFamily: "'PolySans Trial', sans-serif" }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className="flex max-h-full w-full max-w-[420px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#18181b] text-[#fafafa] outline-none"
      >
        <PanelHeader title={title} titleId={titleId} onClose={onClose} closeLabel="Close" />
        <div className="min-h-0 overflow-y-auto px-4 pb-4">
          {description ? (
            <div
              id={descriptionId}
              className="text-[14px] leading-relaxed text-[#fafafa]/75 [overflow-wrap:anywhere]"
            >
              {description}
            </div>
          ) : null}
          {children}
          <div className="mt-4 grid grid-cols-2 gap-2">{footer}</div>
        </div>
      </div>
    </div>
  );
}
