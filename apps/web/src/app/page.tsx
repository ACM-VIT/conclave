import { Suspense } from "react";
import { hasSessionCookie } from "@/lib/session-cookie";
import JoinCardLoading from "./components/JoinCardLoading";
import MeetsClientShell from "./meets-client-shell";

export default async function HomePage() {
  const isSignedIn = await hasSessionCookie();
  return (
    <Suspense fallback={<JoinCardLoading isSignedIn={isSignedIn} />}>
      <MeetsClientShell />
    </Suspense>
  );
}
