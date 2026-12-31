import type { ReactNode } from "react";
import { CARD_DISPLAY_FONT, CARD_GHOST, CARD_PRIMARY } from "./CardFrame";

export function WebinarPage({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#0a0a0b] px-4 py-10 text-[#fafafa]">
      {children}
    </main>
  );
}

export default function WebinarCard({
  title,
  byline,
  headline,
  isCountdown = false,
  note,
  children,
}: {
  title: string;
  byline: string;
  headline?: string;
  isCountdown?: boolean;
  note?: string | null;
  children?: ReactNode;
}) {
  return (
    <section className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0e0e10] p-6 text-center sm:p-8">
      {title ? (
        <h1
          className={`min-h-[27px] text-balance text-[22px] leading-tight [overflow-wrap:anywhere] ${CARD_DISPLAY_FONT}`}
        >
          {title}
        </h1>
      ) : (
        <div className="min-h-[27px]" />
      )}
      <p className="mt-2 min-h-[20px] text-[13.5px] text-[#fafafa]/55">{byline}</p>
      {headline === undefined ? null : (
        <div className="mt-8">
          <p
            className={`flex min-h-[52px] items-center justify-center leading-none tabular-nums ${isCountdown ? "text-[44px] sm:text-[52px]" : "text-[28px]"} ${CARD_DISPLAY_FONT}`}
          >
            {headline}
          </p>
          <p className="mt-2 min-h-[20px] text-pretty text-[13.5px] text-[#fafafa]/55 [overflow-wrap:anywhere]">
            {note}
          </p>
        </div>
      )}
      {children}
    </section>
  );
}

export const WebinarActions = ({ children }: { children: ReactNode }) => (
  <div className="mt-8 flex flex-col gap-2.5">{children}</div>
);

export function WebinarCardLoading() {
  return (
    <WebinarPage>
      <p role="status" className="sr-only">
        Loading the webinar.
      </p>
      <WebinarCard title="" byline="" headline="">
        <WebinarActions>
          <button type="button" disabled className={CARD_PRIMARY}>
            Add to calendar
          </button>
          <button type="button" disabled className={CARD_GHOST}>
            Copy link
          </button>
        </WebinarActions>
      </WebinarCard>
    </WebinarPage>
  );
}
