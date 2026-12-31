import { ArrowLeft, Loader2 } from "lucide-react";
import Image from "next/image";
import type { ReactNode } from "react";
import SiteFooter from "../components/SiteFooter";

export type AuthProviderId = "google" | "apple" | "roblox" | "vercel";

const providerLabels: Record<AuthProviderId, string> = {
  google: "Google",
  apple: "Apple",
  roblox: "Roblox",
  vercel: "Vercel",
};

function ProviderIcon({ provider }: { provider: AuthProviderId }) {
  if (provider === "google") {
    return (
      <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        />
        <path
          fill="#34A853"
          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        />
        <path
          fill="#FBBC05"
          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        />
        <path
          fill="#EA4335"
          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        />
      </svg>
    );
  }

  if (provider === "apple") {
    return (
      <Image
        src="/assets/apple-50.png"
        alt=""
        aria-hidden="true"
        width={20}
        height={20}
        className="h-5 w-5 shrink-0 object-contain"
      />
    );
  }

  if (provider === "roblox") {
    return (
      <Image
        src="/roblox-logo.png"
        alt=""
        aria-hidden="true"
        width={20}
        height={20}
        className="h-5 w-5 shrink-0 object-contain invert"
      />
    );
  }

  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#fff" d="M12 4l8 14H4z" />
    </svg>
  );
}

export function ProviderButton({
  provider,
  isStarting = false,
  disabled,
  onClick,
}: {
  provider: AuthProviderId;
  isStarting?: boolean;
  disabled: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] text-[14px] font-medium text-[#fafafa] transition-colors hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isStarting ? <Loader2 className="h-5 w-5 animate-spin" /> : <ProviderIcon provider={provider} />}
      {isStarting ? "Redirecting..." : `Continue with ${providerLabels[provider]}`}
    </button>
  );
}

export function ProvidersLoading() {
  return (
    <>
      <p role="status" className="sr-only">
        Loading.
      </p>
      <ProviderButton provider="google" disabled />
      <ProviderButton provider="apple" disabled />
    </>
  );
}

export function SignInCard({
  backTo,
  error = null,
  children,
}: {
  backTo: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#0a0a0b] px-4 py-10 text-[#fafafa]">
      <section className="w-full max-w-[420px] rounded-2xl border border-white/10 bg-[#0e0e10] p-5 sm:p-6">
        <a
          href={backTo}
          className="inline-flex items-center gap-2 rounded-full border border-white/10 px-3 py-1.5 text-[12px] text-[#fafafa]/65 transition-colors hover:bg-white/5 hover:text-[#fafafa]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Conclave
        </a>

        <div className="mt-8">
          <p className="text-[13px] text-[#fafafa]/45">authenticate</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[#fafafa]">
            Continue to Conclave
          </h1>
          <p className="mt-2 text-sm leading-6 text-[#fafafa]/55">
            Sign in to schedule meetings, see history, and keep your Conclave
            identity across rooms.
          </p>
        </div>

        <div className="mt-7 grid gap-3">{children}</div>

        {error ? <p className="mt-4 text-sm text-[#F95F4A]">{error}</p> : null}
      </section>
      <SiteFooter className="mt-4" />
    </main>
  );
}

export default function SignInLoading() {
  return (
    <SignInCard backTo="/">
      <ProvidersLoading />
    </SignInCard>
  );
}
