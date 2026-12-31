import { Suspense } from "react";
import BookingClient from "./booking-client";
import BookingLoading from "./booking-loading";

type BookingPageProps = {
  params: Promise<{ username: string; eventSlug: string }>;
};

export default function BookingPage({ params }: BookingPageProps) {
  return (
    <Suspense fallback={<BookingLoading />}>
      <BookingContent params={params} />
    </Suspense>
  );
}

async function BookingContent({ params }: BookingPageProps) {
  const { username, eventSlug } = await params;
  return (
    <BookingClient
      username={decodeURIComponent(username)}
      eventSlug={decodeURIComponent(eventSlug)}
    />
  );
}
