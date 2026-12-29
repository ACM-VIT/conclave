"use client";

import type { ReactNode, Ref } from "react";
import { ArrowLeft, X } from "lucide-react";

const ICON_STROKE = 1.75;
const TITLE_FONT = { fontFamily: "'PolySans Bulky Wide', sans-serif" };

export const PANEL_ICON_BUTTON_CLASS =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#fafafa]/55 transition-colors duration-150 hover:bg-white/[0.06] hover:text-[#fafafa]";
export const PANEL_TEXT_BUTTON_CLASS =
  "h-9 shrink-0 rounded-full px-3 text-[13px] font-medium text-[#fafafa]/60 transition-colors duration-150 hover:bg-white/[0.06] hover:text-[#fafafa]";

export default function PanelHeader({
  title,
  titleId,
  note,
  backLabel,
  onBack,
  closeLabel,
  closeTitle,
  closeRef,
  onClose,
  size = "panel",
  children,
}: {
  title: string;
  titleId?: string;
  note?: ReactNode;
  backLabel?: string;
  onBack?: () => void;
  closeLabel?: string;
  closeTitle?: string;
  closeRef?: Ref<HTMLButtonElement>;
  onClose?: () => void;
  size?: "panel" | "dialog";
  children?: ReactNode;
}) {
  const isDialog = size === "dialog";
  return (
    <header
      className={`flex shrink-0 items-center gap-2 pb-3 ${isDialog ? "px-5 pt-2 sm:pt-5" : "px-4 pt-4"}`}
    >
      {onBack ? (
        <button
          type="button"
          autoFocus
          aria-label={backLabel}
          onClick={onBack}
          className={`-ml-2 ${PANEL_ICON_BUTTON_CLASS}`}
        >
          <ArrowLeft aria-hidden size={18} strokeWidth={ICON_STROKE} />
        </button>
      ) : null}
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <h2
          id={titleId}
          className={`truncate leading-tight text-[#fafafa] ${isDialog ? "text-[22px]" : "text-[15px] font-semibold"}`}
          style={isDialog ? TITLE_FONT : undefined}
        >
          {title}
        </h2>
        {note ? (
          <span className="min-w-0 max-w-[60%] shrink-0 truncate text-[13px] leading-tight text-[#fafafa]/50">{note}</span>
        ) : null}
      </div>
      <div className="-mr-2 flex h-9 shrink-0 items-center gap-1">
        {children}
        {onClose ? (
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            title={closeTitle}
            className={PANEL_ICON_BUTTON_CLASS}
          >
            <X aria-hidden size={18} strokeWidth={ICON_STROKE} />
          </button>
        ) : null}
      </div>
    </header>
  );
}
