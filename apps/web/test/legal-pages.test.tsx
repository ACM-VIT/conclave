// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import DeleteAccountPage from "../src/app/delete-account/page";
import { STATIC_PAGES } from "../src/app/lib/telemetry-schema";
import PrivacyPage from "../src/app/privacy/page";
import SupportPage from "../src/app/support/page";
import TermsPage from "../src/app/terms/page";

vi.mock("../src/app/delete-account/delete-account-client", () => ({
  default: () => <section data-testid="delete-control" />,
}));

const LEGAL = path.resolve(__dirname, "../../../legal");
const APP = path.resolve(__dirname, "../src/app");
const CONTACT = "conclave@acmvit.in";

const PAGES = [
  {
    route: "privacy",
    render: PrivacyPage,
    approvedSha256: "21811d7a0ed7478536de1cf1c065fa127ef82bd62663e16543f626ee50e694c0",
  },
  {
    route: "terms",
    render: TermsPage,
    approvedSha256: "7cba19e7489db539034fac9f68b4474c257c9a5ec721d59a79391d4f4b116d57",
  },
  {
    route: "support",
    render: SupportPage,
    approvedSha256: "31929142e4e40280fecd1f1add401524f408b8833c585ec9a8f578594036912d",
  },
  {
    route: "delete-account",
    render: DeleteAccountPage,
    approvedSha256: "7ef30f1c5e5fb6604d9d5cd44f77c5e5c474a25d4a89b3668cdf8754384ece58",
  },
] as const;

const source = (route: string) => readFileSync(path.join(LEGAL, `${route}.md`), "utf8");

const effectiveDate = () => {
  const { effectiveDate: iso } = JSON.parse(readFileSync(path.join(LEGAL, "effective-date.json"), "utf8")) as {
    effectiveDate: string;
  };
  const [year, month, day] = iso.split("-").map(Number);
  const months = "January February March April May June July August September October November December".split(" ");
  return `${day} ${months[month - 1]} ${year}`;
};

const published = (route: string) => source(route).replace("{{effective-date}}", effectiveDate());

const approvedText = (markdown: string) =>
  markdown
    .split("\n")
    .filter((line) => line.trim() && !/^\|[\s|-]+\|$/.test(line))
    .flatMap((line) => (line.startsWith("|") ? line.slice(1, -1).split("|") : [line.replace(/^(?:#+|-|\d+\.) /, "")]))
    .map((text) => text.replaceAll("**", "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim());

const approvedLinks = (markdown: string) =>
  [...markdown.matchAll(/\]\(([^)]+)\)|conclave@acmvit\.in/g)].map((match) => match[1] ?? `mailto:${CONTACT}`);

const renderMain = (page: () => ReactElement) => {
  document.body.innerHTML = renderToStaticMarkup(page());
  const main = document.querySelector("main");
  if (!main) throw new Error("The page has no main element");
  for (const hidden of main.querySelectorAll("[aria-hidden]")) hidden.remove();
  for (const lineBreak of main.querySelectorAll("br")) lineBreak.replaceWith("\n");
  return main;
};

describe.each(PAGES)("/$route", ({ route, render, approvedSha256 }) => {
  it("keeps the approved text", () => {
    expect(createHash("sha256").update(source(route)).digest("hex")).toBe(approvedSha256);
  });

  it("shows every approved word, in order, and nothing else", () => {
    const shown = [...renderMain(render).querySelectorAll("h1, h2, p, li, th, td")].flatMap((element) =>
      (element.textContent ?? "").split("\n"),
    );
    expect(shown).toEqual(approvedText(published(route)));
  });

  it("links where the approved text links, and to every heading", () => {
    const main = renderMain(render);
    const links = [...main.querySelectorAll("a")].filter((link) => !link.closest("h2")).map((link) => link.getAttribute("href"));
    expect(links).toEqual(approvedLinks(source(route)));
    for (const heading of main.querySelectorAll("h2")) {
      expect(heading.querySelector("a")?.getAttribute("href")).toBe(`#${heading.id}`);
    }
  });

  it("has no loading screen that would hide the text without JavaScript", () => {
    expect(["", route].filter((segment) => existsSync(path.join(APP, segment, "loading.tsx")))).toEqual([]);
  });

  it("is reported as its own page, not as a meeting code", () => {
    expect(STATIC_PAGES).toContain(route);
  });
});

describe("/delete-account", () => {
  it("puts the delete control under its heading", () => {
    const heading = renderMain(DeleteAccountPage).querySelector("#delete-it-now");
    expect(heading?.nextElementSibling?.getAttribute("data-testid")).toBe("delete-control");
  });
});
