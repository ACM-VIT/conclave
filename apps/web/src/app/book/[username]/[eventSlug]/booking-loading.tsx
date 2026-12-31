const Line = ({ className }: { className: string }) => (
  <span className={`block rounded-md bg-white/[0.05] ${className}`} />
);

const CALENDAR_DAYS = 42;

export default function BookingLoading() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#0a0a0b] px-4 py-8 text-[#fafafa]">
      <p role="status" className="sr-only">
        Loading the booking page.
      </p>
      <div className="w-full max-w-[860px]">
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0e0e10] md:grid md:grid-cols-[290px_minmax(0,1fr)]">
          <div className="border-b border-white/10 p-6 md:border-b-0 md:border-r">
            <Line className="h-3.5 w-24" />
            <Line className="mt-3 h-5 w-44" />
            <div className="mt-6 grid gap-3">
              <Line className="h-3.5 w-20" />
              <Line className="h-3.5 w-36" />
              <Line className="h-3.5 w-48" />
            </div>
          </div>
          <div className="p-6 md:min-h-[508px]">
            <div className="flex h-9 items-center justify-center">
              <Line className="h-4 w-32" />
            </div>
            <div className="mt-[42px] grid grid-cols-7 gap-1">
              {Array.from({ length: CALENDAR_DAYS }, (_, day) => (
                <div key={day} className="h-9 rounded-lg bg-white/[0.02]" />
              ))}
            </div>
            <div className="mt-5 min-h-[164px]" />
          </div>
        </div>
      </div>
    </main>
  );
}
