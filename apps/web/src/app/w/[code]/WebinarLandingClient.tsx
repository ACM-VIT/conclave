"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { cutName } from "@conclave/meeting-core/public-name";
import { useSession } from "@/lib/auth-client";
import { buildWebinarPath } from "@/lib/meeting-links";
import { webOrigin } from "@/lib/meeting-origin";
import { CARD_FIELD, CARD_GHOST, CARD_PRIMARY } from "../../components/CardFrame";
import TermsLine from "../../components/TermsLine";
import WebinarCard, {
  WebinarActions,
  WebinarCardLoading,
  WebinarPage,
} from "../../components/WebinarCard";
import { useClipboardCopy } from "../../hooks/useClipboardCopy";
import { askForRecording, webinarByline, webinarCountdown } from "../../lib/webinar-words";
import MeetsClientPage from "../../meets-client-page";

const GUEST_USER_STORAGE_KEY = "conclave:guest-user";
const MAX_ATTENDEE_NAME_LENGTH = 60;

const readStoredGuestName = (): string | null => {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(GUEST_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; name?: unknown };
    if (typeof parsed?.id !== "string" || !parsed.id.startsWith("guest-")) {
      return null;
    }
    return typeof parsed.name === "string" && parsed.name.trim()
      ? parsed.name.trim()
      : null;
  } catch {
    return null;
  }
};

const storeGuestName = (name: string): void => {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(GUEST_USER_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { id?: unknown }) : null;
    const id =
      parsed && typeof parsed.id === "string" && parsed.id.startsWith("guest-")
        ? parsed.id
        : `guest-${crypto.randomUUID()}`;
    window.localStorage.setItem(
      GUEST_USER_STORAGE_KEY,
      JSON.stringify({ id, name }),
    );
  } catch {
  }
};

export type PublicScheduledWebinar = {
  id: string;
  linkSlug: string;
  title: string;
  description: string;
  hostName: string;
  scheduledStartAt: number;
  scheduledEndAt: number;
  status: "scheduled" | "live" | "ended" | "cancelled";
  publicAccess: boolean;
  requiresInviteCode: boolean;
  waitingRoomEnabled: boolean;
  earlyEntryMinutes: number;
  qaEnabled: boolean;
  webinarLink: string;
  roomId: string;
  clientId: string;
  totalJoinCount: number;
  peakAttendeeCount: number;
};

type Props = {
  webinarLinkCode: string;
  clientId: string;
  initialWebinar: PublicScheduledWebinar | null;
};

const buildGoogleCalendarUrl = (webinar: PublicScheduledWebinar, shareUrl: string): string => {
  const startIso = new Date(webinar.scheduledStartAt)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const endIso = new Date(webinar.scheduledEndAt)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: webinar.title,
    dates: `${startIso}/${endIso}`,
    details: `${webinar.description ?? ""}\n\nJoin: ${shareUrl}`,
    location: shareUrl,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

const neverChanges = () => () => {};

export default function WebinarLandingClient({
  webinarLinkCode,
  clientId,
  initialWebinar,
}: Props) {
  const [webinar, setWebinar] = useState<PublicScheduledWebinar | null>(
    initialWebinar,
  );
  const [now, setNow] = useState(() => Date.now());
  const knowsLocalTime = useSyncExternalStore(neverChanges, () => true, () => false);
  const { data: authSession, isPending: isAuthSessionPending } = useSession();
  const [storedGuestName, setStoredGuestName] = useState<string | null>(null);
  const [isGuestNameReady, setIsGuestNameReady] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [isAttendeeReady, setIsAttendeeReady] = useState(false);

  useEffect(() => {
    setStoredGuestName(readStoredGuestName());
    setIsGuestNameReady(true);
  }, []);

  const needsAttendeeName =
    isGuestNameReady &&
    !isAuthSessionPending &&
    !authSession?.user &&
    !storedGuestName;

  const handleSubmitAttendeeName = (): void => {
    const name = cutName(nameDraft.trim(), MAX_ATTENDEE_NAME_LENGTH);
    if (!name) return;
    storeGuestName(name);
    setStoredGuestName(name);
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!webinar) return;
    if (webinar.status === "ended" || webinar.status === "cancelled") return;
    const query = new URLSearchParams({ clientId });
    const refreshWebinar = async () => {
      try {
        const response = await fetch(
          `/api/webinars/by-slug/${encodeURIComponent(webinar.linkSlug)}?${query}`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const data = (await response.json()) as {
          scheduledWebinar?: PublicScheduledWebinar | null;
        };
        if (data?.scheduledWebinar?.clientId === clientId) setWebinar(data.scheduledWebinar);
      } catch {
      }
    };
    const interval = window.setInterval(() => {
      void refreshWebinar();
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [clientId, webinar]);

  const isOpen = useMemo(() => {
    if (!webinar) return true;
    if (webinar.status === "ended" || webinar.status === "cancelled") {
      return false;
    }
    if (webinar.status === "live") return true;
    const earlyMs = (webinar.earlyEntryMinutes ?? 0) * 60 * 1000;
    return now >= webinar.scheduledStartAt - earlyMs;
  }, [webinar, now]);

  useEffect(() => {
    if (
      isOpen &&
      isGuestNameReady &&
      !isAuthSessionPending &&
      (authSession?.user || storedGuestName)
    ) {
      setIsAttendeeReady(true);
    }
  }, [authSession?.user, isAuthSessionPending, isGuestNameReady, isOpen, storedGuestName]);

  const sharePath =
    webinar && buildWebinarPath({ slug: webinar.linkSlug, clientId });
  const shareOrigin = webinar && webOrigin(webinar.webinarLink);
  const shareUrl = sharePath && shareOrigin ? `${shareOrigin}${sharePath}` : null;
  const linkCopy = useClipboardCopy(shareUrl ?? "");
  const details = useMemo(
    () =>
      webinar && {
        title: webinar.title,
        hostName: webinar.hostName,
        startsAt: webinar.scheduledStartAt,
      },
    [webinar],
  );
  const byline = details && knowsLocalTime ? webinarByline(details) : "";

  if (isOpen) {
    if (!isAttendeeReady && (!isGuestNameReady || isAuthSessionPending)) {
      return <WebinarCardLoading />;
    }
    if (!isAttendeeReady && needsAttendeeName) {
      return (
        <WebinarPage>
          <WebinarCard title={webinar?.title ?? "Join the webinar"} byline={byline}>
            <form
              className="mt-8 flex flex-col gap-2.5"
              onSubmit={(event) => {
                event.preventDefault();
                handleSubmitAttendeeName();
              }}
            >
              <input
                type="text"
                value={nameDraft}
                onChange={(event) =>
                  setNameDraft(
                    cutName(event.target.value, MAX_ATTENDEE_NAME_LENGTH),
                  )
                }
                placeholder="Your name"
                aria-label="Your name"
                autoFocus
                data-testid="webinar-attendee-name"
                className={CARD_FIELD}
              />
              <button
                type="submit"
                disabled={!nameDraft.trim()}
                data-testid="webinar-attendee-name-submit"
                className={CARD_PRIMARY}
              >
                Join
              </button>
              <TermsLine action="joining" />
            </form>
          </WebinarCard>
        </WebinarPage>
      );
    }
    return (
      <MeetsClientPage
        initialRoomId={webinarLinkCode}
        forceJoinOnly={true}
        bypassMediaPermissions={true}
        sfuClientId={clientId}
        joinMode="webinar_attendee"
        autoJoinOnMount={true}
        hideJoinUI={true}
        webinar={details}
      />
    );
  }

  if (!webinar) return null;

  if (webinar.status === "ended" || webinar.status === "cancelled") {
    const hasEnded = webinar.status === "ended";
    return (
      <WebinarPage>
        <WebinarCard
          title={webinar.title}
          byline={byline}
          headline={hasEnded ? "Ended" : "Cancelled"}
          note={
            hasEnded
              ? askForRecording(webinar.hostName)
              : `Ask ${webinar.hostName || "the host"} for an update.`
          }
        >
          <WebinarActions>
            <a href="/" className={CARD_GHOST}>
              Home
            </a>
          </WebinarActions>
        </WebinarCard>
      </WebinarPage>
    );
  }

  return (
    <WebinarPage>
      <WebinarCard
        title={webinar.title}
        byline={byline}
        headline={knowsLocalTime ? webinarCountdown(webinar.scheduledStartAt - now) : ""}
        isCountdown
        note="until it starts"
      >
        {webinar.description ? (
          <p className="mt-8 whitespace-pre-line text-left text-[13.5px] leading-relaxed text-[#fafafa]/55 [overflow-wrap:anywhere]">
            {webinar.description}
          </p>
        ) : null}
        <WebinarActions>
          {shareUrl ? (
            <a
              href={buildGoogleCalendarUrl(webinar, shareUrl)}
              target="_blank"
              rel="noreferrer"
              className={CARD_PRIMARY}
            >
              Add to calendar
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => void linkCopy.copy()}
            disabled={!shareUrl}
            className={CARD_GHOST}
          >
            {linkCopy.status === "copied"
              ? "Link copied"
              : linkCopy.status === "failed"
                ? "Couldn't copy"
                : "Copy link"}
          </button>
        </WebinarActions>
        <p role="status" className="sr-only">
          {linkCopy.status === "copied"
            ? "Link copied"
            : linkCopy.status === "failed"
              ? "Couldn't copy link"
              : ""}
        </p>
      </WebinarCard>
    </WebinarPage>
  );
}
