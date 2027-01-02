"use client";

import {
  useCallback,
  useEffect,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ChartBar,
  Hand,
  Maximize2,
  Minimize2,
  MessageCircleQuestion,
  PhoneOff,
  Users,
} from "lucide-react";
import { color, font } from "@conclave/ui-tokens";
import { ControlButton } from "@conclave/ui-tokens/web";
import { gettingReady, webinarByline, type WebinarDetails } from "../lib/webinar-words";
import HotkeyTooltip from "./HotkeyTooltip";
import WebinarCard from "./WebinarCard";

const ICON_STROKE = 1.75;
const FULLSCREEN_BAR_HIDE_MS = 3_500;

const formatElapsed = (since: number, now: number): string => {
  const totalSeconds = Math.max(0, Math.floor((now - since) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
};

const formatViewerCount = (count: number): string =>
  count === 1 ? "1 watching" : `${count} watching`;

export function WebinarView({
  viewRef,
  panelWidth,
  children,
}: {
  viewRef: RefObject<HTMLDivElement | null>;
  panelWidth: number;
  children: ReactNode;
}) {
  return (
    <div ref={viewRef} className="webinar-view flex min-h-0 flex-1 bg-[#18181b]">
      <div
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
        style={{ marginRight: panelWidth }}
      >
        {children}
      </div>
    </div>
  );
}

function WebinarViewerBar({
  title,
  attendeeCount,
  hasLiveStage,
  qaEnabled,
  isQaOpen,
  unseenQaCount,
  onToggleQa,
  isPollsOpen,
  pollsToAnswer,
  onTogglePolls,
  isHandRaised,
  onToggleHand,
  viewRef,
  onLeave,
}: {
  title?: string;
  attendeeCount: number;
  hasLiveStage: boolean;
  qaEnabled: boolean;
  isQaOpen: boolean;
  unseenQaCount: number;
  onToggleQa?: () => void;
  isPollsOpen: boolean;
  pollsToAnswer: number;
  onTogglePolls?: () => void;
  isHandRaised: boolean;
  onToggleHand?: () => void;
  viewRef: RefObject<HTMLDivElement | null>;
  onLeave: () => void;
}) {
  const [isIdle, setIsIdle] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [liveSince, setLiveSince] = useState<number | null>(null);

  useEffect(() => {
    if (hasLiveStage) {
      setLiveSince((previous) => previous ?? Date.now());
    }
  }, [hasLiveStage]);

  useEffect(() => {
    if (!isFullscreen) return;
    let timer = 0;
    const markActive = () => {
      setIsIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIsIdle(true), FULLSCREEN_BAR_HIDE_MS);
    };
    markActive();
    window.addEventListener("pointermove", markActive);
    window.addEventListener("pointerdown", markActive);
    window.addEventListener("keydown", markActive);
    return () => {
      window.removeEventListener("pointermove", markActive);
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      window.clearTimeout(timer);
      setIsIdle(false);
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (!liveSince) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [liveSince]);

  useEffect(() => {
    const syncFullscreen = () =>
      setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () =>
      document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  const supportsFullscreen =
    typeof document !== "undefined" &&
    typeof document.documentElement.requestFullscreen === "function";

  const handleToggleFullscreen = useCallback(() => {
    const change = document.fullscreenElement
      ? document.exitFullscreen()
      : viewRef.current?.requestFullscreen();
    change?.catch(() => undefined);
  }, [viewRef]);

  const isHidden = isFullscreen && isIdle && hasLiveStage && !isQaOpen && !isPollsOpen;
  const handLabel = isHandRaised ? "Lower hand" : "Raise hand";
  const fullscreenLabel = isFullscreen ? "Exit full screen" : "Full screen";

  return (
    <div
      data-webinar-bar
      className={`safe-area-pb @container z-20 w-full shrink-0 bg-[#18181b] transition-opacity duration-200 motion-reduce:transition-none ${
        isFullscreen ? "absolute inset-x-0 bottom-0" : ""
      } ${isHidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
      style={{ fontFamily: font.sans }}
    >
      <div className="grid w-full grid-cols-2 items-center gap-x-4 gap-y-3 px-5 py-3 @lg:grid-cols-[1fr_auto_1fr] @lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5 text-[12px] font-medium leading-tight">
          <span className="truncate" style={{ color: color.text }}>
            {title || "Webinar"}
          </span>
          {liveSince ? (
            <span
              className="shrink-0 tabular-nums"
              style={{ color: color.textMuted }}
            >
              {formatElapsed(liveSince, now)}
            </span>
          ) : null}
        </div>
        <div className="order-last col-span-2 -mx-2 flex flex-wrap items-center justify-center gap-2 @lg:order-none @lg:col-span-1 @lg:mx-0 @lg:gap-2.5">
          {onToggleHand ? (
            <HotkeyTooltip label={handLabel} showWithoutHotkey>
              <ControlButton
                icon={Hand}
                iconSize={20}
                label={handLabel}
                variant={isHandRaised ? "active" : "default"}
                onClick={onToggleHand}
              />
            </HotkeyTooltip>
          ) : null}
          {qaEnabled && onToggleQa ? (
            <HotkeyTooltip label="Q&A" showWithoutHotkey>
              <ControlButton
                icon={MessageCircleQuestion}
                iconSize={20}
                label="Q&A"
                variant={isQaOpen ? "active" : "default"}
                pressed={isQaOpen}
                badge={isQaOpen ? 0 : unseenQaCount}
                onClick={onToggleQa}
              />
            </HotkeyTooltip>
          ) : null}
          {onTogglePolls ? (
            <HotkeyTooltip label="Polls" showWithoutHotkey>
              <ControlButton
                icon={ChartBar}
                iconSize={20}
                label="Polls"
                variant={isPollsOpen ? "active" : "default"}
                pressed={isPollsOpen}
                badge={isPollsOpen ? 0 : pollsToAnswer}
                onClick={onTogglePolls}
              />
            </HotkeyTooltip>
          ) : null}
          {supportsFullscreen ? (
            <HotkeyTooltip label={fullscreenLabel} showWithoutHotkey>
              <ControlButton
                icon={isFullscreen ? Minimize2 : Maximize2}
                iconSize={20}
                label={fullscreenLabel}
                onClick={handleToggleFullscreen}
              />
            </HotkeyTooltip>
          ) : null}
          <HotkeyTooltip label="Leave" showWithoutHotkey>
            <button
              type="button"
              onClick={onLeave}
              aria-label="Leave webinar"
              className="ml-1 inline-flex h-12 w-[68px] items-center justify-center rounded-full bg-[#ea4335] text-white transition-colors duration-[120ms] hover:bg-[#e8533f] active:bg-[#d24a37]"
            >
              <PhoneOff size={20} strokeWidth={ICON_STROKE} />
            </button>
          </HotkeyTooltip>
        </div>
        <div
          className="flex items-center gap-1.5 justify-self-end text-[12px] font-medium leading-tight"
          style={{ color: color.textMuted }}
          title={formatViewerCount(attendeeCount)}
        >
          <Users size={16} strokeWidth={ICON_STROKE} aria-hidden />
          <span className="tabular-nums" aria-hidden>
            {attendeeCount}
          </span>
          <span className="sr-only">{formatViewerCount(attendeeCount)}</span>
        </div>
      </div>
    </div>
  );
}

export function WebinarStageInviteDialog({
  promotedByName,
  onAccept,
  onDismiss,
}: {
  promotedByName?: string;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Stage invitation"
      style={{ fontFamily: font.sans }}
    >
      <div
        className="w-full max-w-sm rounded-2xl border p-6 text-center"
        style={{ backgroundColor: color.surface, borderColor: color.border }}
      >
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#F95F4A]/50 bg-[#F95F4A]/12">
          <Hand size={18} strokeWidth={ICON_STROKE} className="text-[#F95F4A]" />
        </div>
        <h2 className="mt-4 text-[17px] font-semibold text-[#fafafa]">
          You&apos;re invited on stage
        </h2>
        <p className="mt-2 text-[13px] leading-relaxed text-[#fafafa]/60">
          {promotedByName ? `${promotedByName} wants` : "The host wants"} to
          bring you into the conversation. You&apos;ll rejoin as a speaker and
          can turn on your mic and camera.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            data-testid="webinar-invite-accept"
            onClick={onAccept}
            className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-[#F95F4A] text-[14px] font-medium text-white transition-[filter] duration-150 hover:brightness-105"
          >
            Join as a speaker
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex h-11 w-full items-center justify-center rounded-xl border border-white/[0.12] text-[14px] font-medium text-[#fafafa]/80 transition-colors duration-150 hover:bg-white/[0.06]"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}

export function WebinarWaitingCard({
  webinar,
  attendeeCount,
}: {
  webinar: WebinarDetails | null;
  attendeeCount: number;
}) {
  return (
    <WebinarCard
      title={webinar?.title ?? ""}
      byline={webinar ? webinarByline(webinar) : ""}
      headline="Starting soon"
      note={gettingReady(webinar?.hostName, attendeeCount)}
    />
  );
}

export default WebinarViewerBar;
