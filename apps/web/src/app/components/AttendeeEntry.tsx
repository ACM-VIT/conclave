"use client";

import { useEffect, useEffectEvent, useId, useState } from "react";
import {
  WEBINAR_START_CHECK_MS,
  attendeeView,
  attendeeWait,
  type AttendeeAction,
  type AttendeeWait,
} from "../lib/attendee-entry";
import type { JoinCardPhase } from "../lib/join-card";
import type { SetupNotice } from "../lib/setup-notice";
import { webinarByline, type WebinarDetails } from "../lib/webinar-words";
import { CARD_FIELD, CARD_GHOST, CARD_LABEL, CARD_PRIMARY, CardPage, SmallCard } from "./CardFrame";
import WebinarCard, { WebinarActions, WebinarPage } from "./WebinarCard";

function EntryActions({
  actions,
  homeClassName = CARD_GHOST,
}: {
  actions: readonly AttendeeAction[];
  homeClassName?: string;
}) {
  return actions.map(({ label, does }) =>
    does === "home" ? (
      <a key={label} href="/" className={homeClassName}>
        {label}
      </a>
    ) : (
      <button
        key={label}
        type="button"
        onClick={() => window.location.reload()}
        className={CARD_PRIMARY}
      >
        {label}
      </button>
    ),
  );
}

function InviteCodeForm({
  wasWrong,
  isChecking,
  onInviteCode,
}: {
  wasWrong: boolean;
  isChecking: boolean;
  onInviteCode: (inviteCode: string) => void;
}) {
  const inputId = useId();
  const [code, setCode] = useState("");
  useEffect(() => {
    document.getElementById(inputId)?.focus();
  }, [inputId, wasWrong]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!isChecking && code.trim()) onInviteCode(code.trim());
      }}
    >
      <label
        htmlFor={inputId}
        className={wasWrong ? "block text-[11.5px] font-semibold text-[#ff8a78]" : CARD_LABEL}
      >
        {wasWrong ? "That code isn't right" : "Invite code"}
      </label>
      <input
        id={inputId}
        type="text"
        value={code}
        onChange={(event) => setCode(event.target.value)}
        readOnly={isChecking}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={wasWrong || undefined}
        className={`mt-1.5 ${CARD_FIELD}`}
      />
      <button type="submit" className={`mt-4 ${CARD_PRIMARY}`}>
        {isChecking ? "Joining…" : "Join"}
      </button>
    </form>
  );
}

export default function AttendeeEntry({
  phase,
  notice,
  hasLeft,
  isWebinar,
  webinar,
  onInviteCode,
  onRetry,
}: {
  phase: JoinCardPhase;
  notice: SetupNotice | null;
  hasLeft: boolean;
  isWebinar: boolean;
  webinar: WebinarDetails | null;
  onInviteCode: (inviteCode: string) => void;
  onRetry: () => void;
}) {
  const [waitedFor, setWaitedFor] = useState<AttendeeWait | null>(null);
  const view = attendeeView({ phase, notice, hasLeft, waitedFor, isWebinar, webinar });
  const waitsFor = attendeeWait(view);
  if (waitsFor !== waitedFor) setWaitedFor(waitsFor);

  const retry = useEffectEvent(onRetry);
  const isBetweenChecks = waitsFor === "start" && phase.kind !== "joining";
  useEffect(() => {
    if (!isBetweenChecks) return;
    const timer = setTimeout(() => retry(), WEBINAR_START_CHECK_MS);
    return () => clearTimeout(timer);
  }, [isBetweenChecks]);

  const announcement =
    view.card === "webinar"
      ? [`${view.headline.replace("…", "")}.`, view.note].filter(Boolean).join(" ")
      : view.inviteCode?.wasWrong
        ? "That invite code isn't right."
        : view.inviteCode?.isChecking
          ? "Joining."
          : [`${view.title}.`, view.detail].filter(Boolean).join(" ");

  return (
    <>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {view.card === "webinar" ? (
        <WebinarPage>
          <WebinarCard
            title={webinar?.title ?? ""}
            byline={webinar ? webinarByline(webinar) : ""}
            headline={view.headline}
            note={view.note}
          >
            <WebinarActions>
              <EntryActions actions={view.actions} />
            </WebinarActions>
          </WebinarCard>
        </WebinarPage>
      ) : (
        <CardPage>
          <SmallCard title={view.title} detail={view.detail}>
            {view.inviteCode ? (
              <InviteCodeForm
                wasWrong={view.inviteCode.wasWrong}
                isChecking={view.inviteCode.isChecking}
                onInviteCode={onInviteCode}
              />
            ) : (
              <EntryActions
                actions={view.actions}
                homeClassName={view.actions.length === 1 ? CARD_PRIMARY : CARD_GHOST}
              />
            )}
          </SmallCard>
        </CardPage>
      )}
    </>
  );
}
