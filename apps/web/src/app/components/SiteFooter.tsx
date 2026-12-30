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
  underTermsLine = false,
}: {
  className?: string;
  underTermsLine?: boolean;
}) {
  const links = underTermsLine ? HELP_LINKS : [...TERMS_LINKS, ...HELP_LINKS];
  return (
    <footer className={`print:hidden ${className}`}>
      <nav aria-label="Legal and support">
        <ul className="flex flex-wrap items-center justify-center gap-x-1 text-[13px] text-[#fafafa]/60">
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
