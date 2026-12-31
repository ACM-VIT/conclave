import { ArrowLeft, Plus } from "lucide-react";

const Line = ({ className }: { className: string }) => (
  <span className={`block rounded-md bg-white/[0.05] ${className}`} />
);

const SECTIONS = [
  { label: "Booking links", rows: 2, height: "h-16" },
  { label: "Weekly hours", rows: 5, height: "h-11" },
];

export default function ScheduleLoading() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#0a0a0b] px-4 py-8 text-[#fafafa]">
      <p role="status" className="sr-only">
        Loading your schedule.
      </p>
      <div className="w-full max-w-[820px]">
        <a
          href="/"
          className="mb-3 inline-flex items-center gap-2 text-[12.5px] text-[#fafafa]/45 transition-colors hover:text-[#fafafa]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to meet
        </a>
        <div className="rounded-2xl border border-white/10 bg-[#0e0e10]">
          <div className="flex items-center justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
            <div className="flex h-[41px] flex-col justify-center gap-2">
              <Line className="h-3.5 w-[120px]" />
              <Line className="h-3 w-[84px]" />
            </div>
            <button
              type="button"
              disabled
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-[#232327] px-4 text-[13.5px] font-semibold text-[#fafafa]/40"
            >
              <Plus className="h-4 w-4" />
              New event type
            </button>
          </div>
          <div className="space-y-6 p-5 sm:p-6">
            {SECTIONS.map(({ label, rows, height }) => (
              <section key={label}>
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fafafa]/40">
                  {label}
                </p>
                <div className="grid gap-2.5">
                  {Array.from({ length: rows }, (_, row) => (
                    <div
                      key={row}
                      className={`rounded-xl border border-white/10 bg-white/[0.02] ${height}`}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
