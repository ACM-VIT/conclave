"use client";

import { useEffect, useId } from "react";
import { CARD_GHOST, CARD_PRIMARY, CardPage, SmallCard } from "./components/CardFrame";
import { telemetry } from "./lib/telemetry";

export default function RouteError({ error }: { error: Error & { digest?: string } }) {
  const headingId = useId();
  useEffect(() => {
    document.getElementById(headingId)?.focus();
  }, [headingId]);
  useEffect(() => {
    console.error("[Error]", error);
    telemetry.captureException(error, {
      source: "react_error_boundary",
      boundary: "route",
      digest: error.digest,
    });
  }, [error]);

  return (
    <CardPage>
      <SmallCard
        headingId={headingId}
        title="Something went wrong"
        detail="Reload the page to carry on."
      >
        <button type="button" onClick={() => window.location.reload()} className={CARD_PRIMARY}>
          Reload
        </button>
        <a href="/" className={CARD_GHOST}>
          Home
        </a>
      </SmallCard>
    </CardPage>
  );
}
