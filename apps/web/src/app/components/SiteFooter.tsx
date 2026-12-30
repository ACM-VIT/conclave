import TermsLine, { type TermsAction } from "./TermsLine";

const TERMS_LINKS = [
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
];
const HELP_LINKS = [
  { href: "/support", label: "Support" },
  { href: "/delete-account", label: "Delete account" },
];

export default function SiteFooter({
  className = "",
  agreeBy,
}: {
  className?: string;
  agreeBy?: TermsAction;
}) {
  const links = agreeBy ? HELP_LINKS : [...TERMS_LINKS, ...HELP_LINKS];
  return (
    <footer className={`print:hidden ${agreeBy ? "px-5 sm:flex sm:items-center sm:justify-center sm:gap-x-2" : ""} ${className}`}>
      {agreeBy ? <TermsLine action={agreeBy} /> : null}
      <nav aria-label="Legal and support">
        <ul
          className={`flex flex-wrap items-center justify-center gap-x-1 text-[#fafafa]/60 ${agreeBy ? "text-[11.5px]" : "text-[13px]"}`}
        >
          {links.map(({ href, label }) => (
            <li key={href}>
              <a
                href={href}
                className="inline-flex min-h-8 items-center rounded-md px-2 underline-offset-4 transition-colors duration-150 hover:text-[#fafafa] hover:underline"
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
  );
}
