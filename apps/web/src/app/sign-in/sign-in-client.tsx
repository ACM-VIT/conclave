"use client";

import { FlaskConical, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { signIn, useSession } from "@/lib/auth-client";
import { toSafeNextPath } from "../lib/safe-next-path";
import {
  ProviderButton,
  ProvidersLoading,
  SignInCard,
  type AuthProviderId,
} from "./sign-in-card";

type ActiveSignIn = AuthProviderId | "dev";

type ProvidersResponse = {
  providers?: AuthProviderId[];
  devAuth?: boolean;
};

type SignInClientProps = {
  next: string;
};

const providerOrder: AuthProviderId[] = ["google", "apple", "roblox", "vercel"];

const sanitizeNext = (value: string): string => toSafeNextPath(value) ?? "/";

export default function SignInClient({ next }: SignInClientProps) {
  const safeNext = useMemo(() => sanitizeNext(next), [next]);
  const [providers, setProviders] = useState<AuthProviderId[]>([]);
  const [devAuthEnabled, setDevAuthEnabled] = useState(false);
  const [status, setStatus] = useState<"loading" | "idle" | "error">("loading");
  const [activeProvider, setActiveProvider] = useState<ActiveSignIn | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const { data: session } = useSession();

  useEffect(() => {
    if (!session?.user) return;
    window.location.replace(safeNext);
  }, [safeNext, session?.user]);

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setActiveProvider(null);
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    fetch("/api/auth/providers", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: ProvidersResponse | null) => {
        if (cancelled) return;
        const enabled = Array.isArray(data?.providers) ? data.providers : [];
        const ordered = providerOrder.filter((provider) =>
          enabled.includes(provider),
        );
        setProviders(ordered);
        setDevAuthEnabled(Boolean(data?.devAuth));
        setStatus("idle");
      })
      .catch(() => {
        if (cancelled) return;
        setProviders([]);
        setDevAuthEnabled(false);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSignIn = useCallback(
    async (provider: AuthProviderId) => {
      if (activeProvider) return;
      setActiveProvider(provider);
      setError(null);
      try {
        const result = await signIn.social({
          provider,
          callbackURL: `${window.location.origin}${safeNext}`,
        });
        if (result?.error) {
          setError(result.error.message || "Unable to start sign-in.");
          setActiveProvider(null);
        }
      } catch (signInError) {
        setError(
          signInError instanceof Error
            ? signInError.message
            : "Unable to start sign-in.",
        );
        setActiveProvider(null);
      }
    },
    [activeProvider, safeNext],
  );

  const handleDevSignIn = useCallback(async () => {
    if (activeProvider) return;
    setActiveProvider("dev");
    setError(null);
    try {
      const response = await fetch("/api/auth/dev-sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Conclave Dev",
          email: "dev@conclave.local",
        }),
      });
      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null);
        throw new Error(
          data && typeof data === "object" && "error" in data
            ? String((data as { error?: string }).error || "")
            : "Unable to start dev sign-in.",
        );
      }
      window.location.replace(safeNext);
    } catch (devSignInError) {
      setError(
        devSignInError instanceof Error
          ? devSignInError.message
          : "Unable to start dev sign-in.",
      );
      setActiveProvider(null);
    }
  }, [activeProvider, safeNext]);

  return (
    <SignInCard backTo={safeNext} error={error}>
      {status === "loading" ? <ProvidersLoading /> : null}

      {status !== "loading" && providers.length === 0 && !devAuthEnabled ? (
        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 text-sm text-[#fafafa]/55">
          Authentication is not configured for this deployment.
        </div>
      ) : null}

      {status !== "loading" && devAuthEnabled ? (
        <button
          type="button"
          onClick={() => void handleDevSignIn()}
          disabled={activeProvider !== null}
          className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-[#F95F4A]/30 bg-[#F95F4A]/10 text-[14px] font-medium text-[#ffd2cc] transition-colors hover:bg-[#F95F4A]/15 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {activeProvider === "dev" ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <FlaskConical className="h-5 w-5" />
          )}
          {activeProvider === "dev"
            ? "Starting dev session..."
            : "Continue with local dev user"}
        </button>
      ) : null}

      {providers.map((provider) => (
        <ProviderButton
          key={provider}
          provider={provider}
          isStarting={activeProvider === provider}
          disabled={activeProvider !== null}
          onClick={() => void handleSignIn(provider)}
        />
      ))}
    </SignInCard>
  );
}
