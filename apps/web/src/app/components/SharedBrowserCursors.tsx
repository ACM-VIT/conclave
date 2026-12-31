"use client";

import type { SharedBrowserCursorOwner, SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import { avatarColor } from "@conclave/ui-tokens/web";
import { Keyboard } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CursorLayer } from "../lib/shared-browser/cursor-layer";
import { fitPage } from "../lib/shared-browser/page-geometry";
import type { SharedBrowserLink } from "../lib/shared-browser/page-link";

const INK = "#131316";
const GLIDE_CLASS = "[transition:transform_var(--glide)_linear,opacity_160ms_ease-out] motion-reduce:transition-none";

export default function SharedBrowserCursors({
  link,
  pageSize,
  youId,
  nameOf,
}: {
  link: SharedBrowserLink;
  pageSize: SharedBrowserPageSize | null;
  youId: string;
  nameOf: (userId: string) => string;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const cursorsRef = useRef<CursorLayer | null>(null);
  const pageSizeRef = useRef(pageSize);
  const [owners, setOwners] = useState<SharedBrowserCursorOwner[]>([]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const cursors = new CursorLayer(layer, () => {
      if (!pageSizeRef.current) return null;
      const { clientWidth: width, clientHeight: height } = layer;
      const page = fitPage({ left: 0, top: 0, width, height }, pageSizeRef.current);
      return { page, visible: page };
    });
    cursorsRef.current = cursors;
    const observer = new ResizeObserver(() => cursors.place());
    observer.observe(layer);
    const stop = link.watchCursors({ onOwners: setOwners, onCursors: (shown) => cursors.show(shown) });
    return () => {
      stop();
      observer.disconnect();
      cursorsRef.current = null;
    };
  }, [link]);

  useLayoutEffect(() => {
    pageSizeRef.current = pageSize;
    cursorsRef.current?.place();
  }, [nameOf, owners, pageSize]);

  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 select-none overflow-hidden"
      data-shared-browser-cursors
    >
      {owners
        .filter(({ userId }) => userId !== youId)
        .map(({ key, userId }) => ({ key, name: nameOf(userId), color: avatarColor(nameOf(userId), userId) }))
        .map(({ key, name, color }) => (
          <div
            key={key}
            data-cursor={key}
            className={`group absolute left-0 top-0 opacity-0 will-change-transform data-shown:opacity-100 ${GLIDE_CLASS}`}
          >
            <svg width="14" height="17" viewBox="0 0 14 17" className="block origin-top-left overflow-visible">
              <path
                d="M0 0V14.5L4.2 10.8H11.2Z"
                fill={color}
                stroke={INK}
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
            <div
              className={`absolute left-0 top-0 flex max-w-40 items-center gap-1.5 rounded-[5px] border px-1.5 text-[12px] font-semibold leading-[18px] ${GLIDE_CLASS}`}
              style={{ backgroundColor: color, borderColor: INK, color: INK }}
            >
              <span dir="auto" className="min-w-0 truncate">
                {name}
              </span>
              <Keyboard size={13} strokeWidth={2.2} className="hidden shrink-0 group-data-typing:block" />
            </div>
          </div>
        ))}
    </div>
  );
}
