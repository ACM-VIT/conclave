"use client";

import { VideoOff } from "lucide-react";

export default function HeldBackCameraNotice({ dense }: { dense: boolean }) {
  return (
    <div
      role="status"
      data-meet-camera-held-back
      className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/65 text-center font-medium leading-tight text-[#fafafa] ${
        dense ? "gap-1 px-2 text-[11px]" : "gap-2 px-4 text-sm"
      }`}
    >
      <VideoOff
        size={dense ? 16 : 24}
        strokeWidth={1.75}
        className="shrink-0 text-[#F95F4A]"
        aria-hidden="true"
      />
      Others can&apos;t see you
    </div>
  );
}
