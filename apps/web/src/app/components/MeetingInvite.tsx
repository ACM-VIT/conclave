"use client";

import { useId, useState } from "react";
import { Check, Copy, Share, X } from "lucide-react";
import { useClipboardCopy } from "../hooks/useClipboardCopy";
import { meetingLinkFor } from "../lib/meeting-link";

type InviteLifecycle = "awaiting-company" | "had-company" | "dismissed";

export type MeetingInvitePhase = "empty" | "emptied";

interface InviteRecord {
  roomId: string;
  lifecycle: InviteLifecycle;
}

const advanceInvite = (
  record: InviteRecord,
  roomId: string,
  hasCompany: boolean,
): InviteRecord => {
  const current = record.roomId === roomId
    ? record
    : { roomId, lifecycle: "awaiting-company" as const };
  return hasCompany && current.lifecycle === "awaiting-company"
    ? { roomId, lifecycle: "had-company" }
    : current;
};

export function useMeetingInvite(roomId: string, hasCompany: boolean) {
  const [record, setRecord] = useState<InviteRecord>(() =>
    advanceInvite({ roomId, lifecycle: "awaiting-company" }, roomId, hasCompany),
  );
  const next = advanceInvite(record, roomId, hasCompany);
  if (next !== record) setRecord(next);

  const phase: MeetingInvitePhase | null =
    hasCompany || next.lifecycle === "dismissed"
      ? null
      : next.lifecycle === "awaiting-company"
        ? "empty"
        : "emptied";
  const dismiss = () => setRecord({ roomId, lifecycle: "dismissed" });
  return { phase, dismiss };
}

const SHARE_TITLE = "Join my Conclave meeting";

const canUseShareSheet = (isMobile: boolean) =>
  isMobile &&
  typeof navigator !== "undefined" &&
  typeof navigator.share === "function";

interface MeetingInviteProps {
  phase: MeetingInvitePhase;
  roomId: string;
  clientId?: string;
  isMobile: boolean;
  onDismiss: () => void;
}

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fafafa]/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a0b]";

export default function MeetingInvite({
  phase,
  roomId,
  clientId,
  isMobile,
  onDismiss,
}: MeetingInviteProps) {
  const titleId = useId();
  const link = meetingLinkFor(roomId, clientId);
  const { status, copy } = useClipboardCopy(link ?? "");
  const canShare = link !== null && canUseShareSheet(isMobile);

  const share = async () => {
    if (!link) return;
    try {
      await navigator.share({ title: SHARE_TITLE, url: link });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      await copy();
    }
  };

  const announcement =
    status === "copied"
      ? "Meeting link copied"
      : status === "failed"
        ? "Couldn't copy the meeting link"
        : "";
  const title = phase === "emptied"
    ? "Everyone else left"
    : isMobile
      ? "Just you here"
      : "No one else is here yet";
  const idleLabel = canShare ? "Share link" : "Copy link";
  const label = status === "copied" ? "Copied" : status === "failed" ? "Try again" : idleLabel;
  const Icon = status === "copied" ? Check : canShare ? Share : Copy;

  return (
    <section
      aria-labelledby={titleId}
      className="flex h-full w-full items-center justify-center text-[#fafafa]"
      data-meeting-invite={phase}
    >
      <div className="pointer-events-auto inline-flex h-11 max-w-full items-center gap-1 rounded-xl border border-[#fafafa]/10 bg-[#18181b] pl-4 pr-1.5">
        <p id={titleId} className="mr-2 min-w-0 truncate text-[14px] font-medium">
          {title}
        </p>
        {link ? (
          <button
            type="button"
            onClick={() => void (canShare ? share() : copy())}
            aria-label={label}
            className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 text-[13px] font-medium text-[#fafafa] transition-colors hover:bg-white/[0.1] ${focusRing}`}
          >
            <Icon size={15} strokeWidth={status === "copied" ? 2 : 1.8} />
            <span className="grid justify-items-start">
              {[idleLabel, "Copied", "Try again"].map((text) => (
                <span
                  key={text}
                  className={`col-start-1 row-start-1 ${text === label ? "" : "invisible"}`}
                >
                  {text}
                </span>
              ))}
            </span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss invite"
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#fafafa]/60 transition-colors hover:bg-white/[0.06] hover:text-[#fafafa] ${focusRing}`}
        >
          <X size={16} strokeWidth={1.8} />
        </button>
      </div>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </section>
  );
}
