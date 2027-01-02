"use client";

import { Star } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Avatar } from "@conclave/ui-tokens/web";
import {
  CALL_RATING_LABELS,
  describeCallOutcome,
  type CallOutcome,
  type CallPerson,
} from "../lib/call-outcome";
import {
  CARD_GHOST,
  CARD_LABEL,
  CARD_PRIMARY,
  CardHeading,
  CardPage,
  CentredCard,
  SmallCard,
} from "./CardFrame";

interface MeetingOutcomeScreenProps {
  outcome: CallOutcome;
  onRejoin?: () => void;
  onReturnHome: () => void;
  onRate: (rating: number) => void;
}

const personNote = ({ isHost, isYou, name }: CallPerson): string | null =>
  isYou ? (name === "You" ? null : "You") : isHost ? "Host" : null;

function PeopleWhoWereThere({ people }: { people: readonly CallPerson[] }) {
  const labelId = useId();
  return (
    <div className="flex flex-col bg-[#121214] px-6 pt-6 sm:px-8 sm:pt-8 md:contain-size short-screen:px-5 short-screen:pt-5 short-screen:contain-size">
      <p id={labelId} className={CARD_LABEL}>
        Who was in the call
      </p>
      <ul aria-labelledby={labelId} className="mt-2 max-h-49 min-h-0 overflow-y-auto pb-2 md:max-h-none md:pb-0 short-screen:max-h-none short-screen:pb-0">
        {people.map((person) => {
          const note = personNote(person);
          return (
            <li
              key={person.id}
              className="flex h-14 items-center gap-3 border-b border-white/[0.07] text-[15px] last:border-0"
            >
              <Avatar id={person.id} name={person.name} size={32} />
              <span className="min-w-0 truncate">{person.name}</span>
              {note ? (
                <span className="ml-auto shrink-0 text-[13px] text-[#fafafa]/45">{note}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CallRating({ onRate }: { onRate: (rating: number) => void }) {
  const [rating, setRating] = useState<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const labelId = useId();
  const filled = rating ?? preview ?? 0;
  const rate = (value: number) => {
    if (rating !== null) return;
    setRating(value);
    onRate(value);
  };
  return (
    <div className="mt-6 space-y-1.5">
      <p id={labelId} className={CARD_LABEL}>
        {rating === null ? "How was the call?" : "Thanks for the feedback"}
      </p>
      <div
        role="group"
        aria-labelledby={labelId}
        className="flex h-12 items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-2"
        onMouseLeave={() => setPreview(null)}
      >
        {CALL_RATING_LABELS.map((label, index) => {
          const value = index + 1;
          return (
            <button
              key={label}
              type="button"
              aria-label={`${value} of 5, ${label}`}
              aria-pressed={rating === value}
              title={label}
              onClick={() => rate(value)}
              onMouseEnter={() => setPreview(value)}
              onFocus={() => setPreview(value)}
              onBlur={() => setPreview(null)}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F95F4A]/50"
            >
              <Star
                size={22}
                strokeWidth={1.6}
                aria-hidden
                className={value <= filled ? "fill-[#F95F4A] text-[#F95F4A]" : "text-[#fafafa]/45"}
              />
            </button>
          );
        })}
      </div>
      <p role="status" className="sr-only">
        {rating === null ? "" : "Thanks for the feedback."}
      </p>
    </div>
  );
}

export default function MeetingOutcomeScreen({
  outcome,
  onRejoin,
  onReturnHome,
  onRate,
}: MeetingOutcomeScreenProps) {
  const view = describeCallOutcome(outcome);
  const headingId = useId();
  useEffect(() => {
    document.getElementById(headingId)?.focus();
  }, [headingId]);

  const rejoin = view.canRejoin ? onRejoin : undefined;
  const actions = (
    <>
      {rejoin ? (
        <button type="button" onClick={rejoin} className={CARD_PRIMARY}>
          Rejoin
        </button>
      ) : null}
      <button type="button" onClick={onReturnHome} className={rejoin ? CARD_GHOST : CARD_PRIMARY}>
        Home
      </button>
    </>
  );

  return (
    <CardPage>
      {view.showsPeople ? (
        <CentredCard className="max-w-[420px] overflow-hidden md:grid md:max-w-5xl md:grid-cols-2 lg:grid-cols-[4fr_3fr] short-screen:grid short-screen:max-w-5xl short-screen:grid-cols-2">
          <PeopleWhoWereThere people={outcome.people} />
          <div className="p-6 sm:p-8 short-screen:p-5">
            <CardHeading id={headingId} title={view.title} detail={view.detail} />
            {view.asksForRating ? <CallRating onRate={onRate} /> : null}
            <div className="mt-7 flex flex-col gap-2.5">{actions}</div>
          </div>
        </CentredCard>
      ) : (
        <SmallCard headingId={headingId} title={view.title} detail={view.detail}>
          {actions}
        </SmallCard>
      )}
    </CardPage>
  );
}
