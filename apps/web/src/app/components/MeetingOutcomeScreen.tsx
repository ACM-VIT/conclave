"use client";

import { Star } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Avatar } from "@conclave/ui-tokens/web";
import {
  CALL_RATING_LABELS,
  describeCallOutcome,
  peopleToShow,
  type CallOutcome,
  type CallPerson,
} from "../lib/call-outcome";
import {
  CARD_GHOST,
  CARD_LABEL,
  CARD_PRIMARY,
  CardHeading,
  CardPage,
  SmallCard,
  WideCard,
} from "./CardFrame";

interface MeetingOutcomeScreenProps {
  outcome: CallOutcome;
  onRejoin?: () => void;
  onReturnHome: () => void;
  onRate: (rating: number) => void;
}

const personNote = ({ isHost, isYou, name }: CallPerson): string | null =>
  isYou ? (name === "You" ? null : "You") : isHost ? "Host" : null;

function PeopleInCall({ people }: { people: readonly CallPerson[] }) {
  const { shown, more } = peopleToShow(people);
  const labelId = useId();
  const row = "flex h-14 items-center gap-3 border-b border-white/[0.07] text-[15px] last:border-0";
  return (
    <div className="flex flex-1 flex-col bg-[#121214] p-5 sm:p-8 md:min-h-[551px] short-screen:min-h-0">
      <p id={labelId} className={CARD_LABEL}>
        In the call
      </p>
      <ul aria-labelledby={labelId} className="mt-2">
        {shown.map((person) => {
          const note = personNote(person);
          return (
            <li key={person.id} className={row}>
              <Avatar id={person.id} name={person.name} size={32} />
              <span className="min-w-0 truncate">{person.name}</span>
              {note ? (
                <span className="ml-auto shrink-0 text-[13px] text-[#fafafa]/45">{note}</span>
              ) : null}
            </li>
          );
        })}
        {more > 0 ? (
          <li className={`${row} text-[#fafafa]/55`}>
            and {more} more
          </li>
        ) : null}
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
        <WideCard left={<PeopleInCall people={outcome.people} />}>
          <div className="flex flex-1 flex-col">
            <CardHeading id={headingId} title={view.title} detail={view.detail} />
            {view.asksForRating ? <CallRating onRate={onRate} /> : null}
            <div className="min-h-6 flex-1" />
            <div className="flex flex-col gap-2.5">{actions}</div>
          </div>
        </WideCard>
      ) : (
        <SmallCard headingId={headingId} title={view.title} detail={view.detail}>
          {actions}
        </SmallCard>
      )}
    </CardPage>
  );
}
