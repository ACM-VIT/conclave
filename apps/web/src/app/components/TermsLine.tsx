const LINK =
  "rounded-sm text-[#fafafa]/80 underline decoration-[#fafafa]/30 underline-offset-2 transition-colors duration-150 hover:text-[#fafafa]";

export type TermsAction = "joining" | "starting" | "starting or joining";

export default function TermsLine({ action }: { action: TermsAction }) {
  return (
    <p className="text-balance text-center text-[11.5px] leading-4 text-[#fafafa]/55">
      By {action}, you agree to the{" "}
      <a href="/terms" target="_blank" rel="noreferrer" className={LINK}>
        Terms
      </a>{" "}
      and{" "}
      <a href="/privacy" target="_blank" rel="noreferrer" className={LINK}>
        Privacy Policy
      </a>
      .
    </p>
  );
}
