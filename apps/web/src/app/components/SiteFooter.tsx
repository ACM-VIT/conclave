const LINKS = [
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "/support", label: "Support" },
  { href: "/delete-account", label: "Delete account" },
] as const;

export default function SiteFooter({ className = "" }: { className?: string }) {
  return (
    <footer className={`print:hidden ${className}`}>
      <nav aria-label="Terms, privacy and support">
        <ul className="flex flex-wrap items-center justify-center gap-x-1 text-[13px] text-[#fafafa]/60">
          {LINKS.map(({ href, label }) => (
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
