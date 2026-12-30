"use client";

import type { SharedBrowserPageSize } from "@conclave/meeting-core/shared-browser";
import { useEffect, useRef, useState, type RefObject } from "react";
import { attachPageInput } from "../lib/shared-browser/page-input";
import type { SharedBrowserLink } from "../lib/shared-browser/page-link";
import { showPagePicture } from "../lib/shared-browser/page-picture";
import SharedBrowserCursors from "./SharedBrowserCursors";

const isApple = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform);

const writeClipboard = async (text: Promise<string>) => {
  if (typeof ClipboardItem === "undefined") {
    await navigator.clipboard.writeText(await text);
    return;
  }
  const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
  await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
};

export default function SharedBrowserPage({
  link,
  rendererSha256,
  label,
  canUse,
  isCovered,
  keyboardRef,
  youId,
  nameOf,
  onShown,
  onFailed,
}: {
  link: SharedBrowserLink;
  rendererSha256: string;
  label: string;
  canUse: boolean;
  isCovered: boolean;
  keyboardRef: RefObject<HTMLTextAreaElement | null>;
  youId: string;
  nameOf: (userId: string) => string;
  onShown: () => void;
  onFailed: () => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<SharedBrowserPageSize | null>(null);
  const [size, setSize] = useState<SharedBrowserPageSize | null>(null);

  useEffect(() => {
    const frame = pictureRef.current;
    const assetsUrl = link.assetsUrl();
    if (!frame || !assetsUrl) return;
    return showPagePicture({
      frame,
      link,
      assetsUrl,
      rendererSha256,
      onSize: (drawnSize) => {
        sizeRef.current = drawnSize;
        setSize(drawnSize);
        onShown();
      },
      onFailed,
    });
  }, [link, onFailed, onShown, rendererSha256]);

  useEffect(() => {
    const surface = surfaceRef.current;
    const keyboard = keyboardRef.current;
    if (!canUse || !surface || !keyboard) return;
    return attachPageInput({
      surface,
      keyboard,
      isMac: isApple(),
      pageSize: () => sizeRef.current,
      send: link.send,
      control: (action) => void link.control(action),
      copy: link.copy,
      writeClipboard,
    });
  }, [canUse, keyboardRef, link]);

  return (
    <div
      ref={surfaceRef}
      className={`absolute inset-0 ${canUse ? "touch-none select-none" : ""} ${isCovered ? "invisible" : ""}`}
      data-shared-browser-page={size ? "shown" : "waiting"}
    >
      <div ref={pictureRef} className="absolute inset-0" role="img" aria-label={label} />
      <SharedBrowserCursors link={link} pageSize={size} youId={youId} nameOf={nameOf} />
      {canUse ? (
        <textarea
          ref={keyboardRef}
          aria-label={label}
          aria-description="Keys go to this page. Press Escape to leave it."
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="peer pointer-events-none absolute left-0 top-0 h-px w-px resize-none overflow-hidden border-0 bg-transparent p-0 text-[16px] opacity-0"
        />
      ) : null}
    </div>
  );
}
