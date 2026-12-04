import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BYTE_BUDGETS,
  CLAUDE_POINTER,
  findAdrProblems,
  findLinkProblems,
  findProblems,
  inlineCodeTokens,
  isFileNameToken,
  isPathToken,
  isSymbolToken,
  localLinkPath,
  markdownLinkTargets,
  tokenIdentifiers,
} from "./check-agent-docs.mjs";

const knownFrom = (symbols) => (asked) => new Set(asked.filter((symbol) => symbols.includes(symbol)));

const fileNamesOf = (files) => new Set(files.map((file) => file.split("/").pop()));

const run = (files, { exists = [], symbols = [] } = {}) =>
  findProblems({
    docs: Object.keys(files),
    read: (file) => files[file],
    exists: (file) => exists.includes(file),
    knownSymbols: knownFrom(symbols),
    fileNames: fileNamesOf([...exists, ...Object.keys(files)]),
  });

const runLinks = (files, exists = []) =>
  findLinkProblems({
    files: Object.keys(files),
    read: (file) => files[file],
    exists: (file) => exists.includes(file) || file in files,
  });

const runAdrs = (files, { exists = [], symbols = [] } = {}) =>
  findAdrProblems({
    files: Object.keys(files),
    read: (file) => files[file],
    exists: (file) => exists.includes(file) || file in files,
    knownSymbols: knownFrom(symbols),
    fileNames: fileNamesOf([...exists, ...Object.keys(files)]),
  });

const adr = (number, slug, code = "") => ({
  [`docs/adr/${number}-${slug}.md`]: `# ${number}. ${slug}\n\n- Status: Accepted\n\n## Decision\n\nUse \`notInCode\`.\n\n## Code\n\n${code}\n`,
});

const index = (...numbers) =>
  `# ADRs\n\n## Index\n\n| ADR |\n| --- |\n${numbers.map(([number, slug]) => `| [${number}](${number}-${slug}.md) |`).join("\n")}\n`;

test("a CLAUDE.md that is only the AGENTS.md pointer passes", () => {
  assert.deepEqual(run({ "AGENTS.md": "ok\n", "CLAUDE.md": CLAUDE_POINTER }), []);
});

test("a CLAUDE.md with its own prose drifts and fails", () => {
  const problems = run({ "AGENTS.md": "ok\n", "CLAUDE.md": "# Notes\nDo things.\n" });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /must contain exactly "@AGENTS.md"/);
});

test("a CLAUDE.md without a sibling AGENTS.md fails", () => {
  const problems = run({ "AGENTS.md": "ok\n", "apps/x/CLAUDE.md": CLAUDE_POINTER });
  assert.deepEqual(problems, ["apps/x/CLAUDE.md: has no sibling AGENTS.md"]);
});

test("named paths resolve against the doc's folder or the repo root", () => {
  const files = { "apps/conclave-skip/AGENTS.md": "Edit `Sources/App.swift` and `scripts/x.mjs`, not `Gone/File.swift`.\n" };
  const problems = run(files, { exists: ["apps/conclave-skip/Sources/App.swift", "scripts/x.mjs"] }).filter((problem) => problem.includes("names missing path"));
  assert.deepEqual(problems, ["apps/conclave-skip/AGENTS.md: names missing path `Gone/File.swift`"]);
});

test("named CamelCase symbols must still exist in code", () => {
  const problems = run({ "AGENTS.md": "Use `MeetingEntryOverlayPolicy` and `RemovedThingPolicy`.\n" }, { symbols: ["MeetingEntryOverlayPolicy"] });
  assert.deepEqual(problems, ["AGENTS.md: names `RemovedThingPolicy`, which no source file defines or uses"]);
});

test("instruction files over budget or without a budget fail", () => {
  const big = "x".repeat(BYTE_BUDGETS["AGENTS.md"] + 1);
  assert.match(run({ "AGENTS.md": big })[0], /over its \d+ byte budget/);
  assert.match(run({ "packages/new/AGENTS.md": "hi\n" })[0], /new agent instruction file/);
});

test("fenced code is ignored and token shapes are recognised", () => {
  assert.deepEqual(inlineCodeTokens("```bash\ncd `nope/x`\n```\nsee `a/b.ts`\n"), ["a/b.ts"]);
  assert.equal(isPathToken("apps/web/src"), true);
  assert.equal(isPathToken("apps/web/src/app/api/rooms/[roomId]/route.ts"), true);
  assert.equal(isPathToken("https://example.com/a"), false);
  assert.equal(isPathToken("swift build"), false);
  assert.equal(isSymbolToken("ChatMessage"), true);
  assert.equal(isSymbolToken("JAVA_HOME"), false);
  assert.equal(isSymbolToken("Swift"), false);
});

test("tilde fences, longer fences and indented code blocks are code, not prose", () => {
  const files = {
    "docs/a.md": [
      "Intro.",
      "",
      "~~~md",
      "[tilde](missing.md)",
      "~~~",
      "",
      "````md",
      "```",
      "[nested](missing.md)",
      "```",
      "````",
      "",
      "    [indented](missing.md)",
      "    `gone/path.ts`",
      "",
    ].join("\n"),
  };
  assert.deepEqual(runLinks(files), []);
  assert.deepEqual(inlineCodeTokens(files["docs/a.md"]), []);
});

test("indented lines inside a list or right after a paragraph are still prose", () => {
  const files = {
    "docs/b.md": ["- item", "", "    [in list](gone-one.md)", "", "Paragraph", "    [lazy](gone-two.md)", ""].join("\n"),
  };
  assert.deepEqual(runLinks(files), ["docs/b.md: links to missing `gone-one.md`", "docs/b.md: links to missing `gone-two.md`"]);
});

test("a fence left open inside a list ends with the list, so a link after it is checked", () => {
  const files = { "docs/c.md": ["- item", "", "  ```md", "  example", "", "[broken](missing.md)", ""].join("\n") };
  assert.deepEqual(runLinks(files), ["docs/c.md: links to missing `missing.md`"]);
});

test("fences nested in list items and quotes are code, whatever their indent", () => {
  const files = {
    "docs/d.md": [
      "- item",
      "",
      "    ```md",
      "    [example](gone-one.md)",
      "    `gone/one.ts`",
      "    ```",
      "",
      "> ```md",
      "> [quoted](gone-two.md)",
      "> ```",
      "",
    ].join("\n"),
  };
  assert.deepEqual(runLinks(files), []);
  assert.deepEqual(inlineCodeTokens(files["docs/d.md"]), []);
});

test("relative links that resolve against the linking file's folder pass", () => {
  const files = {
    "README.md": "See [web](./apps/web/README.md#setup), [ADRs](docs/adr/README.md?plain=1), [top](#top), [site](https://example.com/x) and [mail](mailto:a@b.c).\n",
    "apps/web/README.md": "Back to [root](../../README.md) and the ![shot](docs/shot%201.png \"Shot\").\n[ref]: ../../docs/adr/README.md\n",
    "docs/adr/README.md": "`[not a link](gone.md)`\n\n```md\n[also not](gone.md)\n```\n",
  };
  assert.deepEqual(runLinks(files, ["apps/web/docs/shot 1.png"]), []);
});

test("a relative link to a missing file fails, unless the linking file is vendored", () => {
  const files = {
    "docs/ops/backups.md": "Read [the runbook](../runbooks/restore.md) and [up](../../../outside.md).\n",
    "packages/ui-tokens/icons/vendor/material-symbols/ATTRIBUTION.md": "[gone](PLAN.md)\n",
    "apps/conclave-skip/Darwin/fastlane/metadata/notes.md": "[gone](PLAN.md)\n",
  };
  assert.deepEqual(runLinks(files), [
    "docs/ops/backups.md: links to missing `../runbooks/restore.md`",
    "docs/ops/backups.md: links to missing `../../../outside.md`",
  ]);
});

test("link targets drop anchors and queries and skip external schemes", () => {
  assert.deepEqual(markdownLinkTargets("[a](x.md#h) [b](<y z.md>) [c](f(1).md) <a href=\"q.md\">q</a>"), ["x.md#h", "y z.md", "f(1).md", "q.md"]);
  assert.equal(localLinkPath("x.md?raw=1#h"), "x.md");
  assert.equal(localLinkPath("#only-anchor"), null);
  assert.equal(localLinkPath("HTTPS://example.com"), null);
  assert.equal(localLinkPath("mailto:a@b.c"), null);
});

test("ADRs with unique numbers that the README index lists all pass", () => {
  const files = {
    ...adr("0000", "template", "- `path/to/file.ts`: `symbolName`"),
    ...adr("0001", "first"),
    ...adr("0002", "second"),
    "docs/adr/README.md": `Copy [the template](0000-template.md).\n\n${index(["0001", "first"], ["0002", "second"])}`,
  };
  assert.deepEqual(runAdrs(files), []);
});

test("a shared ADR number, an unindexed ADR and an index row for a missing ADR fail", () => {
  const files = {
    ...adr("0001", "first"),
    ...adr("0002", "second"),
    ...adr("0002", "also-second"),
    "docs/adr/README.md": index(["0001", "first"], ["0002", "second"], ["0003", "gone"]),
  };
  assert.deepEqual(runAdrs(files), [
    "docs/adr/0002-second.md, docs/adr/0002-also-second.md: share ADR number 0002; give the newer one the next free number",
    "docs/adr/README.md: the Index does not link docs/adr/0002-also-second.md",
    "docs/adr/README.md: links docs/adr/0003-gone.md, which is not an ADR file",
  ]);
});

test("ADR Code sections and index rows that name live paths and symbols pass", () => {
  const code = "- `packages/sfu/server/rooms.ts`: `settleOwnership`, `Room.adoptGeneration`, `holdsLease(channelId, generation)`, `ROOM_LEASE_MS`, `init.ts`, `test(\"ADR 0001: ...\")`";
  const files = {
    ...adr("0001", "first", code),
    "docs/adr/README.md": `${index(["0001", "first"])}| | \`packages/sfu/server/rooms.ts\`: \`settleOwnership\` |\n`,
  };
  const symbols = ["settleOwnership", "adoptGeneration", "holdsLease"];
  assert.deepEqual(runAdrs(files, { exists: ["packages/sfu/server/rooms.ts", "packages/sfu/server/init.ts"], symbols }), []);
});

test("ADR Code sections and index rows that name gone paths or symbols fail; Decision prose and retired ADRs are not checked", () => {
  const files = {
    ...adr("0001", "first", "- `packages/sfu/server/scheduledMeetings.ts`: `fenceMeeting(meetingId, generation, held)`, `Room.promoteClientToAdmin`"),
    "docs/adr/0002-retired.md": "# 0002. Retired\n\n- Status: Superseded by 0001\n\n## Code\n\n- `gone/file.ts`: `goneSymbol`\n",
    "docs/adr/README.md": `${index(["0001", "first"], ["0002", "retired"])}| | \`isProvenanceHash\` |\n`,
  };
  assert.deepEqual(runAdrs(files), [
    "docs/adr/0001-first.md: names missing path `packages/sfu/server/scheduledMeetings.ts`",
    "docs/adr/README.md: names `isProvenanceHash`, which no source file defines or uses",
    "docs/adr/0001-first.md: names `fenceMeeting`, which no source file defines or uses",
    "docs/adr/0001-first.md: names `promoteClientToAdmin`, which no source file defines or uses",
  ]);
});

test("a bare file name in an ADR Code section or index row must name a tracked file", () => {
  const files = {
    ...adr("0001", "first", "- `eslint.config.js`: `baseRules`; `package.json`; `createApp.ts`; `.md`"),
    "docs/adr/README.md": `${index(["0001", "first"])}| | \`eslint.config.js\`: \`baseRules\` |\n`,
  };
  const exists = ["eslint.config.mjs", "package.json", "packages/sfu/server/http/createApp.ts"];
  assert.deepEqual(runAdrs(files, { exists, symbols: ["baseRules"] }), [
    "docs/adr/README.md: names `eslint.config.js`, which no tracked file is called",
    "docs/adr/0001-first.md: names `eslint.config.js`, which no tracked file is called",
  ]);
  assert.equal(isFileNameToken("index.d.ts"), true);
  assert.equal(isFileNameToken(".md"), false);
  assert.equal(isFileNameToken("pnpm check"), false);
});

test("a bare file name in an instruction file must name a tracked file", () => {
  const problems = run({ "AGENTS.md": "Edit `package.json`, not `eslint.config.js`.\n" }, { exists: ["package.json"] });
  assert.deepEqual(problems, ["AGENTS.md: names `eslint.config.js`, which no tracked file is called"]);
});

test("identifiers come from dotted names and calls, not from file names", () => {
  assert.deepEqual(tokenIdentifiers("VideoTileRenderer.surfaceGoneAfterDetach"), ["VideoTileRenderer", "surfaceGoneAfterDetach"]);
  assert.deepEqual(tokenIdentifiers("holdsLease(channelId, generation)"), ["holdsLease"]);
  assert.deepEqual(tokenIdentifiers("createApp.ts"), []);
  assert.deepEqual(tokenIdentifiers("Reach"), []);
  assert.deepEqual(tokenIdentifiers("check:swift-events"), []);
});
