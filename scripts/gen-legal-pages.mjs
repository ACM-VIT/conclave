#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromMarkdown } from "mdast-util-from-markdown";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_DIR = path.join(ROOT, "legal");
const WEB_OUTPUT = "apps/web/src/app/lib/legal-documents.generated.ts";
const SWIFT_OUTPUT = "apps/conclave-skip/Sources/Conclave/Features/Account/LegalDocuments.generated.swift";
const CONTACT_EMAIL = "conclave@acmvit.in";
const EFFECTIVE_DATE_MARK = "{{effective-date}}";

const WEB_PAGES = ["privacy", "terms", "support", "delete-account"];
const NATIVE_PAGES = ["privacy", "terms", "support"];

const fail = (message) => {
  throw new Error(message);
};

export const readableDate = (iso) => {
  const date = new Date(`${iso}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) {
    fail(`legal/effective-date.json needs a real date as YYYY-MM-DD, not ${JSON.stringify(iso)}`);
  }
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
};

const slugOf = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const linkEmails = (span) => {
  if (span.href) return [span];
  return span.text
    .split(CONTACT_EMAIL)
    .flatMap((text, index) => [
      ...(index > 0 ? [{ ...span, text: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}` }] : []),
      ...(text ? [{ ...span, text }] : []),
    ]);
};

const spansOf = (nodes, style = {}) =>
  nodes.flatMap((node) => {
    if (node.type === "text") return linkEmails({ ...style, text: node.value });
    if (node.type === "strong") return spansOf(node.children, { ...style, bold: true });
    if (node.type === "link") {
      if (!/^(?:https:\/\/|#)/.test(node.url)) fail(`Unsupported link ${node.url}`);
      return spansOf(node.children, { ...style, href: node.url });
    }
    return fail(`Unsupported inline ${node.type}`);
  });

const linesOf = (spans) => {
  const lines = [[]];
  for (const span of spans) {
    span.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text) lines.at(-1).push({ ...span, text });
    });
  }
  return lines;
};

const parseInline = (markdown) => {
  const { children } = fromMarkdown(markdown);
  if (children.length !== 1 || children[0].type !== "paragraph") fail(`Unsupported table cell ${markdown}`);
  return spansOf(children[0].children);
};

const parseTable = (source) => {
  const rows = source.split("\n").map((line) => {
    if (!/^\|.*\|$/.test(line)) fail(`Unsupported table row ${line}`);
    return line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
  });
  const [header, rule, ...body] = rows;
  if (!rule?.every((cell) => /^-{3,}$/.test(cell)) || body.length === 0) fail("A table needs a header, a rule and rows");
  if (rows.some((row) => row.length !== header.length)) fail("Every table row needs the same number of cells");
  return { kind: "table", header, rows: body.map((row) => row.map(parseInline)) };
};

export const parseLegalPage = (markdown) => {
  const [title, ...nodes] = fromMarkdown(markdown).children;
  if (title?.type !== "heading" || title.depth !== 1) fail("A legal page starts with its title");
  const blocks = nodes.map((node) => {
    const source = markdown.slice(node.position.start.offset, node.position.end.offset);
    if (node.type === "heading" && node.depth === 2) {
      const text = spansOf(node.children).map((span) => span.text).join("");
      return { kind: "heading", id: slugOf(text), text };
    }
    if (node.type === "paragraph" && source.startsWith("|")) return parseTable(source);
    if (node.type === "paragraph") return { kind: "paragraph", lines: linesOf(spansOf(node.children)) };
    if (node.type === "list") {
      const items = node.children.map((item) => {
        if (item.children.length !== 1 || item.children[0].type !== "paragraph") fail("A list item holds one paragraph");
        return spansOf(item.children[0].children);
      });
      return { kind: "list", ordered: node.ordered, items };
    }
    return fail(`Unsupported block ${node.type}`);
  });
  const ids = blocks.filter((block) => block.kind === "heading").map((block) => block.id);
  if (new Set(ids).size !== ids.length) fail("Two headings share a link");
  for (const [, target] of markdown.matchAll(/\]\(#([^)]+)\)/g)) {
    if (!ids.includes(target)) fail(`No heading for the link #${target}`);
  }
  return { title: spansOf(title.children).map((span) => span.text).join(""), blocks };
};

export const renderWeb = (documents) =>
  [
    'import type { LegalDocument } from "./legal-document";',
    "",
    `export const LEGAL_DOCUMENTS = ${JSON.stringify(documents, null, 2)} satisfies Record<string, LegalDocument>;`,
    "",
  ].join("\n");

const swiftString = (text) => JSON.stringify(text).replace(/\\u([0-9a-f]{4})/gi, "\\u{$1}");

const swiftSpans = (spans) =>
  `[${spans
    .map(({ text, bold, href }) =>
      [`LegalSpan(text: ${swiftString(text)}`, `isBold: ${Boolean(bold)}`, `link: ${swiftString(href ?? "")})`].join(", "),
    )
    .join(", ")}]`;

const swiftBlocksOf = (block) => {
  if (block.kind === "heading") return [{ kind: "heading", spans: [{ text: block.text }] }];
  if (block.kind === "paragraph") {
    return [{ kind: "paragraph", spans: block.lines.flatMap((line, index) => (index > 0 ? [{ text: "\n" }, ...line] : line)) }];
  }
  if (block.kind === "list") {
    return block.items.map((spans, index) => ({ kind: block.ordered ? "step" : "bullet", marker: block.ordered ? `${index + 1}.` : "\u2022", spans }));
  }
  return block.rows.map(([name, ...cells]) => ({
    kind: "row",
    spans: name,
    cells: cells.map((spans, index) => ({ label: block.header[index + 1], spans })),
  }));
};

export const renderSwift = (documents) => {
  const pages = NATIVE_PAGES.map((page) => {
    const blocks = documents[page].blocks.flatMap(swiftBlocksOf).map(({ kind, marker = "", spans, cells = [] }, id) => {
      const cellList = cells.map(({ label, spans: value }) => `LegalCell(label: ${swiftString(label)}, spans: ${swiftSpans(value)})`);
      return `        LegalBlock(id: ${id}, kind: LegalBlockKind.${kind}, marker: ${swiftString(marker)}, spans: ${swiftSpans(spans)}, cells: [${cellList.join(", ")}])`;
    });
    return `    static let ${page}: [LegalBlock] = [\n${blocks.join(",\n")}\n    ]`;
  });
  return `enum LegalDocuments {\n${pages.join("\n\n")}\n}\n`;
};

const generate = () => {
  const { effectiveDate } = JSON.parse(readFileSync(path.join(SOURCE_DIR, "effective-date.json"), "utf8"));
  const date = readableDate(effectiveDate);
  const documents = Object.fromEntries(
    WEB_PAGES.map((page) => [
      page,
      parseLegalPage(readFileSync(path.join(SOURCE_DIR, `${page}.md`), "utf8").replaceAll(EFFECTIVE_DATE_MARK, date)),
    ]),
  );
  return [
    [WEB_OUTPUT, renderWeb(documents)],
    [SWIFT_OUTPUT, renderSwift(documents)],
  ];
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  let stale = false;
  for (const [file, content] of generate()) {
    const target = path.join(ROOT, file);
    if (!check) {
      writeFileSync(target, content);
      continue;
    }
    let current = "";
    try {
      current = readFileSync(target, "utf8");
    } catch {}
    if (current !== content) {
      stale = true;
      console.error(`${file} does not match legal/. Run pnpm generate:legal-pages.`);
    }
  }
  if (stale) process.exitCode = 1;
}
