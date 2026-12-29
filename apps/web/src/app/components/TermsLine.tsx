import { PRIVACY_URL, TERMS_URL } from "../lib/legal-links";

const LINK =
  "rounded-sm text-[#fafafa]/80 underline decoration-[#fafafa]/30 underline-offset-2 transition-colors duration-150 hover:text-[#fafafa]";

export default function TermsLine({ action }: { action: "joining" | "starting" }) {
  return (
    <p className="text-balance text-center text-[11.5px] leading-4 text-[#fafafa]/55">
      By {action}, you agree to the{" "}
      <a href={TERMS_URL} target="_blank" rel="noreferrer" className={LINK}>
        Terms
      </a>{" "}
      and{" "}
      <a href={PRIVACY_URL} target="_blank" rel="noreferrer" className={LINK}>
        Privacy Policy
      </a>
      .
    </p>
  );
}
