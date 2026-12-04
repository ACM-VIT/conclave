import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromMarkdown } from "mdast-util-from-markdown";

export const CLAUDE_POINTER = "@AGENTS.md\n";

export const BYTE_BUDGETS = {
  "AGENTS.md": 1200,
};

export const LINK_CHECK_SKIPS = [/^apps\/conclave-skip\/(?:.+\/)?fastlane\//, /^packages\/ui-tokens\/icons\/vendor\//];

export const ADR_INDEX = "docs/adr/README.md";

const SELF_TEST = "scripts/check-agent-docs.test.mjs";

const ADR_FILE = /^docs\/adr\/(\d{4})-[^/]+\.md$/;
const ADR_TEMPLATE_NUMBER = "0000";
const ADR_CODE_HEADING = /^#{2,3}\s+(?:Code|Implementation)\b/i;
const ADR_INDEX_HEADING = /^##\s+Index\b/;
const ADR_RETIRED_STATUS = /^- Status:\s*(?:Superseded|Deprecated)\b/im;
const FILE_NAME = /\.(?:[cm]?[jt]sx?|json|kt|swift|py|css|sh|ya?ml|md|html|txt)$/;

const LINK_PATTERNS = [
  /\]\(\s*(<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)/g,
  /^ {0,3}\[[^\]\n]+\]:\s*(<[^>\n]*>|\S+)/gm,
  /\b(?:href|src)\s*=\s*["']([^"'\n]+)["']/gi,
];

const codeBlockRanges = (node, ranges = []) => {
  if (node.type === "code") ranges.push([node.position.start.offset, node.position.end.offset]);
  else for (const child of node.children ?? []) codeBlockRanges(child, ranges);
  return ranges;
};

const stripCodeBlocks = (text) =>
  codeBlockRanges(fromMarkdown(text))
    .reverse()
    .reduce((out, [start, end]) => out.slice(0, start) + out.slice(start, end).replace(/[^\n]/g, "") + out.slice(end), text);

const stripInlineCode = (text) => text.replace(/``[^\n]*?``|`[^`\n]*`/g, "");

export const inlineCodeTokens = (text) =>
  [...stripCodeBlocks(text).matchAll(/`([^`\n]+)`/g)].map((match) => match[1].trim());

export const isPathToken = (token) =>
  /^[\w.@[\]-]+(\/[\w.@[\]-]+)+\/?$/.test(token) && !token.includes("://") && !/^\d/.test(token);

export const isFileNameToken = (token) => /^[\w@-][\w.@-]*$/.test(token) && FILE_NAME.test(token);

export const isSymbolToken = (token) => /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$/.test(token);

export const isIdentifierToken = (token) => isSymbolToken(token) || /^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/.test(token);

export const tokenIdentifiers = (token) => {
  const reference = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\(.*\))?$/.exec(token);
  if (!reference || FILE_NAME.test(reference[1])) return [];
  return reference[1].split(".").filter(isIdentifierToken);
};

export const markdownSections = (text, heading) => {
  const sections = [];
  let level = 0;
  for (const line of stripCodeBlocks(text).split("\n")) {
    const marker = /^(#{1,6})\s/.exec(line);
    if (marker && level > 0 && marker[1].length <= level) level = 0;
    if (level > 0) {
      sections[sections.length - 1].push(line);
    } else if (marker && heading.test(line)) {
      level = marker[1].length;
      sections.push([]);
    }
  }
  return sections.map((lines) => lines.join("\n"));
};

export const markdownLinkTargets = (text) => {
  const prose = stripInlineCode(stripCodeBlocks(text));
  return LINK_PATTERNS.flatMap((pattern) => [...prose.matchAll(pattern)].map((match) => match[1].replace(/^<(.*)>$/, "$1")));
};

export const localLinkPath = (target) => {
  if (target.startsWith("#") || target.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  const bare = target.replace(/[?#].*$/, "");
  if (bare === "") return null;
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
};

export const resolveLink = (doc, linkPath) =>
  path.posix.normalize(linkPath.startsWith("/") ? linkPath.slice(1) : path.posix.join(path.posix.dirname(doc), linkPath)).replace(/\/$/, "");

const linkedFiles = (doc, text) =>
  markdownLinkTargets(text)
    .map(localLinkPath)
    .filter((linkPath) => linkPath !== null)
    .map((linkPath) => resolveLink(doc, linkPath));

const namedPathExists = (doc, token, exists) =>
  [path.posix.join(path.posix.dirname(doc), token), token].some((candidate) => exists(candidate));

const missingPathProblem = (doc, token, exists, fileNames) => {
  if (isPathToken(token)) return namedPathExists(doc, token, exists) ? null : `${doc}: names missing path \`${token}\``;
  if (isFileNameToken(token) && !namedPathExists(doc, token, exists) && !fileNames.has(token)) return `${doc}: names \`${token}\`, which no tracked file is called`;
  return null;
};

const missingSymbolProblem = (doc, symbol) => `${doc}: names \`${symbol}\`, which no source file defines or uses`;

export const findProblems = ({ docs, read, exists, knownSymbols, fileNames = new Set() }) => {
  const problems = [];
  const names = new Set(docs);
  const symbolsByDoc = [];
  for (const doc of docs) {
    const dir = path.posix.dirname(doc);
    const text = read(doc);
    if (path.posix.basename(doc) === "CLAUDE.md") {
      if (text !== CLAUDE_POINTER) problems.push(`${doc}: must contain exactly "@AGENTS.md" so Claude and Codex read one file`);
      if (!names.has(path.posix.join(dir, "AGENTS.md"))) problems.push(`${doc}: has no sibling AGENTS.md`);
      continue;
    }
    const budget = BYTE_BUDGETS[doc];
    if (budget === undefined) {
      problems.push(`${doc}: new agent instruction file; add it to BYTE_BUDGETS in scripts/check-agent-docs.mjs only if a check cannot carry the rule`);
    } else if (Buffer.byteLength(text) > budget) {
      problems.push(`${doc}: ${Buffer.byteLength(text)} bytes is over its ${budget} byte budget; move the rule into a lint, test or type instead`);
    }
    const symbols = [];
    for (const token of new Set(inlineCodeTokens(text))) {
      const missing = missingPathProblem(doc, token, exists, fileNames);
      if (missing) problems.push(missing);
      else if (isSymbolToken(token)) symbols.push(token);
    }
    symbolsByDoc.push([doc, symbols]);
  }
  const known = knownSymbols([...new Set(symbolsByDoc.flatMap(([, symbols]) => symbols))]);
  for (const [doc, symbols] of symbolsByDoc) {
    for (const symbol of symbols) if (!known.has(symbol)) problems.push(missingSymbolProblem(doc, symbol));
  }
  return problems;
};

export const findLinkProblems = ({ files, read, exists }) => {
  const problems = [];
  for (const file of files) {
    if (LINK_CHECK_SKIPS.some((skip) => skip.test(file))) continue;
    for (const target of new Set(markdownLinkTargets(read(file)))) {
      const linkPath = localLinkPath(target);
      if (linkPath === null) continue;
      const resolved = resolveLink(file, linkPath);
      if (resolved === ".." || resolved.startsWith("../") || !exists(resolved)) {
        problems.push(`${file}: links to missing \`${target}\``);
      }
    }
  }
  return problems;
};

export const findAdrProblems = ({ files, read, exists, knownSymbols, fileNames = new Set() }) => {
  const problems = [];
  const adrs = files.filter((file) => ADR_FILE.test(file));
  const numberOf = (adr) => ADR_FILE.exec(adr)[1];
  const byNumber = new Map();
  for (const adr of adrs) byNumber.set(numberOf(adr), [...(byNumber.get(numberOf(adr)) ?? []), adr]);
  for (const [number, sharing] of byNumber) {
    if (sharing.length > 1) problems.push(`${sharing.join(", ")}: share ADR number ${number}; give the newer one the next free number`);
  }
  const codeSections = [];
  if (adrs.length > 0 && !files.includes(ADR_INDEX)) {
    problems.push(`${ADR_INDEX}: missing; it must index every ADR`);
  } else if (adrs.length > 0) {
    const index = read(ADR_INDEX);
    const indexSection = markdownSections(index, ADR_INDEX_HEADING).join("\n");
    const listed = new Set(linkedFiles(ADR_INDEX, indexSection));
    for (const adr of adrs) {
      if (numberOf(adr) !== ADR_TEMPLATE_NUMBER && !listed.has(adr)) problems.push(`${ADR_INDEX}: the Index does not link ${adr}`);
    }
    for (const target of new Set(linkedFiles(ADR_INDEX, index))) {
      if (ADR_FILE.test(target) && !adrs.includes(target)) problems.push(`${ADR_INDEX}: links ${target}, which is not an ADR file`);
    }
    codeSections.push([ADR_INDEX, indexSection]);
  }
  for (const adr of adrs) {
    const text = read(adr);
    if (numberOf(adr) !== ADR_TEMPLATE_NUMBER && !ADR_RETIRED_STATUS.test(text)) {
      codeSections.push([adr, markdownSections(text, ADR_CODE_HEADING).join("\n")]);
    }
  }
  const symbolsByDoc = [];
  for (const [doc, section] of codeSections) {
    const symbols = new Set();
    for (const token of new Set(inlineCodeTokens(section))) {
      const missing = missingPathProblem(doc, token, exists, fileNames);
      if (missing) problems.push(missing);
      else if (!isPathToken(token)) for (const identifier of tokenIdentifiers(token)) symbols.add(identifier);
    }
    symbolsByDoc.push([doc, [...symbols]]);
  }
  const known = knownSymbols([...new Set(symbolsByDoc.flatMap(([, symbols]) => symbols))]);
  for (const [doc, symbols] of symbolsByDoc) {
    for (const symbol of symbols) if (!known.has(symbol)) problems.push(missingSymbolProblem(doc, symbol));
  }
  return problems;
};

const main = () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  const exists = (file) => existsSync(path.join(root, file));
  const tracked = (pathspecs) => [...new Set(git(["ls-files", "--cached", "--others", "--exclude-standard", "--", ...pathspecs]).split("\n"))].filter((file) => file !== "" && exists(file));
  const read = (file) => readFileSync(path.join(root, file), "utf8");
  const knownSymbols = (symbols) => {
    if (symbols.length === 0) return new Set();
    try {
      const matches = git(["grep", "--untracked", "-h", "-o", "-I", "-w", "-F", ...symbols.flatMap((symbol) => ["-e", symbol]), "--", ".", ":!*.md", `:!${SELF_TEST}`]);
      return new Set(matches.split("\n"));
    } catch (error) {
      if (error.status === 1) return new Set();
      throw error;
    }
  };
  const docs = tracked(["AGENTS.md", "CLAUDE.md", "**/AGENTS.md", "**/CLAUDE.md"]);
  const markdown = tracked(["*.md"]);
  const fileNames = new Set(tracked(["."]).map((file) => path.posix.basename(file)));
  const problems = [
    ...findProblems({ docs, read, exists, knownSymbols, fileNames }),
    ...findLinkProblems({ files: markdown, read, exists }),
    ...findAdrProblems({ files: markdown, read, exists, knownSymbols, fileNames }),
  ];
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`agent docs ok (${docs.length} instruction files, ${markdown.length} markdown files)`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
