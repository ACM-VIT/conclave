"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { X } from "lucide-react";
import { color } from "@conclave/ui-tokens";

const EDGE_GAP = 8;
const ARROW_INSET = 23;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

interface CoachmarkProps {
  anchorRef: RefObject<HTMLElement | null>;
  title: string;
  description?: string;
  onDismiss: () => void;
  width?: string;
  visual?: React.ReactNode;
}

export default function Coachmark({
  anchorRef,
  title,
  description,
  onDismiss,
  width = "w-[15rem]",
  visual,
}: CoachmarkProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState({ left: 0, arrowLeft: 0 });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const place = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      const origin = panel.offsetParent;
      if (!anchor || !origin) return;
      const panelWidth = panel.offsetWidth;
      const container = origin.getBoundingClientRect();
      const holdsPanel = container.width >= panelWidth;
      const windowRight = document.documentElement.clientWidth - EDGE_GAP;
      const min = holdsPanel ? Math.max(EDGE_GAP, container.left) : EDGE_GAP;
      const max = (holdsPanel ? Math.min(windowRight, container.right) : windowRight) - panelWidth;
      const target = anchor.left + anchor.width / 2;
      const panelLeft = clamp(target - panelWidth / 2, min, Math.max(min, max));
      const left = panelLeft - container.left - origin.clientLeft;
      const arrowLeft = clamp(target - panelLeft, ARROW_INSET, panelWidth - ARROW_INSET);
      setPlacement((current) =>
        current.left === left && current.arrowLeft === arrowLeft ? current : { left, arrowLeft },
      );
    };
    place();
    const observer = new ResizeObserver(place);
    if (anchorRef.current) observer.observe(anchorRef.current);
    for (let element: Element | null = panel; element; element = element.parentElement) {
      observer.observe(element);
    }
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchorRef]);

  return (
    <div
      ref={panelRef}
      role="status"
      className={
        `absolute bottom-full z-50 mb-3 ${width} max-w-[calc(100vw-1rem)] ` +
        "origin-bottom animate-[meet-popover-in_150ms_cubic-bezier(0.22,1,0.36,1)]"
      }
      style={{ left: placement.left }}
    >
      <div
        className="rounded-2xl border p-3 pr-2.5"
        style={{ backgroundColor: color.surfaceRaised, borderColor: color.border }}
      >
        {visual ? <div className="mb-2.5 pr-0.5">{visual}</div> : null}
        <div className="flex items-start gap-2.5">
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-[13.5px] font-medium leading-snug" style={{ color: color.text }}>
              {title}
            </p>
            {description ? (
              <p
                className="mt-0.5 text-balance text-[12px] leading-snug"
                style={{ color: color.textMuted }}
              >
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss tip"
            className="shrink-0 rounded-md p-1 transition-[background-color,color] duration-[120ms] hover:bg-white/[0.08]"
            style={{ color: color.textFaint }}
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <div
        className="absolute top-full h-[7px] w-[14px] -translate-x-1/2 overflow-hidden"
        style={{ left: placement.arrowLeft }}
        aria-hidden
      >
        <div
          className="absolute left-1/2 top-0 h-[10px] w-[10px] -translate-x-1/2 -translate-y-1/2 rotate-45 border-b border-r"
          style={{ backgroundColor: color.surfaceRaised, borderColor: color.border }}
        />
      </div>
    </div>
  );
}
