import type { ReactNode } from "react";
import MeetsHeader from "./MeetsHeader";
import SiteFooter from "./SiteFooter";
import type { TermsAction } from "./TermsLine";

export const CARD_FIELD =
  "w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 h-12 short-screen:h-11 text-[15px] text-[#fafafa] placeholder:text-[#fafafa]/30 transition-[border-color,background-color] duration-150 focus:border-[#F95F4A]/60 focus:bg-white/[0.05] focus:outline-none disabled:opacity-50";
export const CARD_PRIMARY =
  "inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl short-screen:h-11 bg-[#F95F4A] text-[15px] font-medium text-white transition-[filter] duration-150 hover:brightness-[1.05] disabled:bg-[#232327] disabled:text-[#fafafa]/40 disabled:cursor-not-allowed";
export const CARD_GHOST =
  "inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl short-screen:h-11 border border-white/10 bg-white/[0.04] text-[15px] font-medium text-[#fafafa] transition-colors duration-150 hover:bg-white/[0.08] disabled:opacity-50";
export const CARD_JOIN_INLINE =
  "inline-flex h-12 w-[76px] shrink-0 items-center justify-center rounded-xl short-screen:h-11 border border-white/10 bg-white/[0.06] text-[15px] font-medium text-[#fafafa] transition-colors duration-150 hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:bg-white/[0.03] disabled:text-[#fafafa]/40";
export const CARD_JOIN_BAR =
  "max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-5 max-sm:-my-[11px] max-sm:bg-[#0e0e10] max-sm:px-5 max-sm:py-[11px] max-sm:shadow-[0_0_0_1px_#0e0e10]";
export const CARD_LABEL = "block text-[11.5px] font-semibold text-[#fafafa]/40";
export const CARD_PREVIEW =
  "relative flex min-h-[calc(76px+9.25rem)] flex-1 flex-col bg-[#121214] sm:aspect-video sm:h-auto sm:flex-none md:aspect-auto short-screen:aspect-auto short-screen:min-h-[calc(76px+9.25rem)]";
export const CARD_DISPLAY_FONT = "font-bold [font-family:var(--font-polysans-wide)]";

export function CardHeading({
  title,
  detail,
  action,
  id,
}: {
  title: string;
  detail?: string | null;
  action?: ReactNode;
  id?: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <h1
          id={id}
          tabIndex={id ? -1 : undefined}
          className={`min-w-0 text-[22px] leading-tight text-[#fafafa] outline-none [overflow-wrap:anywhere] ${CARD_DISPLAY_FONT}`}
        >
          {title}
        </h1>
        {action}
      </div>
      {detail ? <p className="text-pretty text-[13.5px] text-[#fafafa]/55 [overflow-wrap:anywhere]">{detail}</p> : null}
    </div>
  );
}

export function WideCard({
  left,
  children,
  agreeBy,
}: {
  left: ReactNode;
  children: ReactNode;
  agreeBy?: TermsAction;
}) {
  return (
    <main className="flex min-h-dvh w-full flex-col items-stretch px-0 pt-[calc(env(safe-area-inset-top,0px)+5rem)] sm:items-center sm:justify-center sm:px-4 sm:pb-10 short-screen:pb-3">
      <div className="flex w-full flex-1 flex-col bg-[#0e0e10] sm:block sm:flex-none sm:max-w-5xl sm:overflow-hidden sm:rounded-2xl sm:border sm:border-white/10 md:grid md:grid-cols-2 lg:grid-cols-[4fr_3fr] short-screen:grid short-screen:grid-cols-2">
        {left}
        <div className="flex min-h-0 shrink-0 flex-col gap-3 p-5 pb-3 sm:gap-6 sm:p-8 sm:pb-[calc(2rem+env(safe-area-inset-bottom,0px))] short-screen:gap-2.5 short-screen:p-5 short-screen:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
          {children}
        </div>
      </div>
      <SiteFooter
        agreeBy={agreeBy}
        className="bg-[#0e0e10] pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:mt-4 sm:bg-transparent sm:pb-0 short-screen:mt-2"
      />
    </main>
  );
}

export function CentredCard({ children, className }: { children: ReactNode; className: string }) {
  return (
    <main className="flex min-h-dvh w-full flex-col items-center justify-center px-4 py-20">
      <section className={`w-full rounded-2xl border border-white/10 bg-[#0e0e10] ${className}`}>
        {children}
      </section>
      <SiteFooter className="mt-4" />
    </main>
  );
}

export function SmallCard({
  title,
  detail,
  headingId,
  children,
}: {
  title: string;
  detail?: string | null;
  headingId?: string;
  children?: ReactNode;
}) {
  return (
    <CentredCard className="max-w-[420px] p-6 sm:p-8">
      <CardHeading id={headingId} title={title} detail={detail} />
      {children ? <div className="mt-7 flex flex-col gap-2.5">{children}</div> : null}
    </CentredCard>
  );
}

export function CardPage({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-dvh w-full bg-[#0a0a0b] text-[#fafafa]">
      <MeetsHeader isJoined={false} />
      {children}
    </div>
  );
}
