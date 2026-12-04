import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import conclave from "../oxlint-plugin.mjs";
import { oxlintBin, runOxlint } from "../oxlint.mjs";
import { extractComments } from "./extract.mjs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const bin = oxlintBin(repoRoot);
const config = {
  plugins: [],
  categories: { correctness: "off" },
  jsPlugins: [fileURLToPath(new URL("../oxlint-plugin.mjs", import.meta.url))],
  rules: { "conclave/no-comments": "error" },
};
const messageIds = new Map(Object.entries(conclave.rules["no-comments"].meta.messages).map(([id, text]) => [text, id]));

const lintFiles = (files) => {
  const root = mkdtempSync(path.join(tmpdir(), "no-comments-"));
  try {
    writeFileSync(path.join(root, ".oxlintrc.json"), JSON.stringify(config));
    for (const [file, code] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), code);
    }
    const result = runOxlint(["--format=json", ...Object.keys(files)], { cwd: root, bin });
    const { diagnostics } = JSON.parse(result.stdout);
    return Object.fromEntries(
      Object.keys(files).map((file) => [
        file,
        diagnostics
          .filter((diagnostic) => diagnostic.filename.replace(/^\.\//, "") === file && diagnostic.code === "conclave(no-comments)")
          .map(({ labels: [{ span }], message }) => ({ line: span.line, column: span.column, messageId: messageIds.get(message) }))
          .sort((a, b) => a.line - b.line || a.column - b.column)
          .map(({ line, messageId }) => ({ line, messageId })),
      ]),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const lint = (code, filename) => lintFiles({ [filename]: code })[filename];

const fixture = [
  "#!/usr/bin/env node",
  "// Copyright 2025 Example Inc. SPDX-License-Identifier: MIT",
  "",
  "/// <reference types=\"node\" />",
  "// @vitest-environment happy-dom",
  "import x from \"./x\";",
  "const url = \"https://example.com/*\"; // trailing",
  "/* eslint-disable no-console -- prints the report */",
  "// eslint-disable-next-line no-console",
  "console.log(x); /* inline */",
  "// @ts-expect-error",
  "const y: string = 1;",
  "// @ts-expect-error the vendor type omits numbers",
  "const z: string = 2;",
  "// prettier-ignore",
  "const view = <div>// text {/* jsx */}</div>;",
  "// eslint-disable-next-line -- blanket",
  "//# sourceMappingURL=a.js.map",
].join("\n");

test("reports every comment outside the allowlist", () => {
  assert.deepEqual(lint(fixture, "fixture.tsx"), [
    { line: 7, messageId: "comment" },
    { line: 9, messageId: "directiveReason" },
    { line: 10, messageId: "comment" },
    { line: 11, messageId: "directiveReason" },
    { line: 16, messageId: "comment" },
    { line: 17, messageId: "selfDisable" },
  ]);
});

test("the rule and the extractor flag the same comments", () => {
  const extracted = extractComments(fixture, "fixture.tsx")
    .filter((comment) => !comment.allowed)
    .map((comment) => comment.line);
  assert.deepEqual(
    lint(fixture, "fixture.tsx").map((problem) => problem.line),
    extracted,
  );
});

test("a file with only allowed comments passes", () => {
  assert.deepEqual(lint("#!/usr/bin/env node\n/// <reference types=\"node\" />\nexport {};\n", "cli.mjs"), []);
});

test("copyright case and spacing do not change the license exemption", () => {
  const notices = [
    "COPYRIGHT 2026 Example Inc.",
    "Copyright  2026  Example Inc.",
    "Copyright\t(C)\t2024 - 2026\tExample Inc.",
  ];
  const results = lintFiles(
    Object.fromEntries(notices.map((notice, index) => [`notice-${index}.ts`, `// ${notice}\n// Copyright dialog uses the new layout.\nexport {};\n`])),
  );
  notices.forEach((notice, index) => {
    assert.deepEqual(results[`notice-${index}.ts`], [{ line: 2, messageId: "comment" }], notice);
  });
});

test("the next-line form cannot switch the rule off", () => {
  const results = lintFiles({
    "eslint.ts": "// eslint-disable-next-line conclave/no-comments -- sneaky\nconst a = 1; // hidden\n",
    "oxlint.ts": "// oxlint-disable-next-line conclave/no-comments -- sneaky\nconst a = 1; // hidden\n",
  });
  assert.deepEqual(results["eslint.ts"], [{ line: 1, messageId: "selfDisable" }]);
  assert.deepEqual(results["oxlint.ts"], [{ line: 1, messageId: "selfDisable" }]);
});

test("an oxlint directive with a reason is allowed", () => {
  assert.deepEqual(lint("/* oxlint-disable no-console -- prints the report */\nconsole.log(1);\n", "report.mjs"), []);
});

test("new app scaffolds pass the comment rule without suppressions", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "comment-scaffold-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, "package.json"), "{}");
  const scaffold = fileURLToPath(new URL("../../../packages/apps-sdk/scripts/create-app-integration.mjs", import.meta.url));
  for (const runtime of ["authority", "doc"]) {
    const id = `lint-${runtime}`;
    execFileSync(process.execPath, [scaffold, id, "--runtime", runtime, "--root", root]);
    const app = path.join(root, "src/apps", id);
    const files = readdirSync(app, { recursive: true }).filter((file) => /\.tsx?$/.test(file));
    assert.ok(files.length > 0);
    const results = lintFiles(Object.fromEntries(files.map((file) => [file, readFileSync(path.join(app, file), "utf8")])));
    for (const file of files) assert.deepEqual(results[file], [], `${id}/${file}`);
  }
});
