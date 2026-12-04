import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { STALE_SUPPRESSIONS, lint as lintWith, verdict } from "../oxlint.mjs";

const wrapper = fileURLToPath(new URL("../oxlint.mjs", import.meta.url));
const plugin = fileURLToPath(new URL("../oxlint-plugin.mjs", import.meta.url));

const project = (t, files, suppressions) => {
  const root = mkdtempSync(path.join(tmpdir(), "lint-suppressions-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    path.join(root, ".oxlintrc.json"),
    JSON.stringify({ plugins: [], categories: { correctness: "off" }, jsPlugins: [plugin], rules: { "conclave/no-comments": "error" } }),
  );
  for (const [file, code] of Object.entries(files)) writeFileSync(path.join(root, file), code);
  if (suppressions) writeFileSync(path.join(root, "oxlint-suppressions.json"), JSON.stringify(suppressions));
  return root;
};

const lint = (root) => spawnSync(process.execPath, [wrapper, "--disable-nested-config", "."], { cwd: root, encoding: "utf8" });

const counted = (count) => ({ "a.ts": { "conclave/no-comments": { count } } });

test("a clean tree passes and says so", (t) => {
  const result = lint(project(t, { "a.ts": "export const a = 1;\n" }));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /oxlint: no problems in 1 files with 1 rules\./);
});

test("suppressions that no longer occur pass, with a note to prune", (t) => {
  const root = project(t, { "a.ts": "// one\nexport const a = 1;\n" }, counted(3));
  const result = lint(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /no longer occur\. Lint passes; `pnpm comments:prune` lowers them\./);
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, "oxlint-suppressions.json"), "utf8")), counted(3));
});

test("a comment over the suppressed count fails and lists every comment in the file", (t) => {
  const result = lint(project(t, { "a.ts": "// one\n// two\nexport const a = 1;\n" }, counted(1)));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /a\.ts:1:1/);
  assert.match(result.stdout, /a\.ts:2:1/);
});

test("a new file with a comment fails even when other entries are stale", (t) => {
  const result = lint(project(t, { "a.ts": "export const a = 1;\n", "b.ts": "// new\nexport const b = 1;\n" }, counted(2)));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /b\.ts:1:1/);
});

test("only the stale-suppression summary is forgiven", () => {
  const stale = { message: STALE_SUPPRESSIONS, severity: "error", filename: "", labels: [] };
  const finding = { message: "Delete this comment.", severity: "error", filename: "a.ts", labels: [] };
  const warning = { ...finding, severity: "warning" };
  assert.equal(verdict({ status: 1, diagnostics: [stale] }).exitCode, 0);
  assert.equal(verdict({ status: 1, diagnostics: [stale, finding] }).exitCode, 1);
  assert.equal(verdict({ status: 0, diagnostics: [warning] }).exitCode, 0);
  assert.equal(verdict({ status: 1, diagnostics: [warning] }).exitCode, 1);
  assert.equal(verdict({ status: 1, diagnostics: [{ ...stale, filename: "a.ts" }] }).exitCode, 1);
});

test("a run that failed to start, crashed or was stopped is never forgiven", () => {
  const stale = { message: STALE_SUPPRESSIONS, severity: "error", filename: "", labels: [] };
  assert.equal(verdict({ status: 2, diagnostics: [stale] }).exitCode, 1);
  assert.equal(verdict({ status: null, signal: "SIGKILL", diagnostics: [stale] }).exitCode, 1);
  assert.equal(verdict({ status: 1, error: new Error("spawn EAGAIN"), diagnostics: [stale] }).exitCode, 1);
});

const fakeOxlint = (t, tail) => {
  const root = mkdtempSync(path.join(tmpdir(), "fake-oxlint-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const report = { diagnostics: [{ message: STALE_SUPPRESSIONS, severity: "error", filename: "", labels: [] }], number_of_files: 1, number_of_rules: 1 };
  const bin = path.join(root, "oxlint.mjs");
  writeFileSync(bin, `import { writeSync } from "node:fs";\nwriteSync(1, ${JSON.stringify(JSON.stringify(report))});\n${tail}\n`);
  return { root, bin };
};

test("lint fails when oxlint prints only stale entries and then is killed or exits abnormally", (t) => {
  const killed = fakeOxlint(t, 'process.kill(process.pid, "SIGKILL");');
  assert.notEqual(lintWith([], { cwd: killed.root, bin: killed.bin }), 0);
  const crashed = fakeOxlint(t, "process.exit(2);");
  assert.notEqual(lintWith([], { cwd: crashed.root, bin: crashed.bin }), 0);
  const normal = fakeOxlint(t, "process.exit(1);");
  assert.equal(lintWith([], { cwd: normal.root, bin: normal.bin }), 0);
});

test("--deny-warnings and --max-warnings still fail on warnings when stale entries are forgiven", (t) => {
  const root = project(t, { "a.ts": "export const a = 1;\n", "b.ts": "debugger;\nexport {};\n" }, counted(2));
  const run = (...extra) => spawnSync(process.execPath, [wrapper, "--disable-nested-config", "-W", "no-debugger", ...extra, "."], { cwd: root, encoding: "utf8" });
  assert.equal(run().status, 0);
  assert.match(run().stdout, /Lint passes/);
  const denied = run("--deny-warnings");
  assert.equal(denied.status, 1);
  assert.match(denied.stdout, /entries that no longer occur/);
  assert.doesNotMatch(denied.stdout, /Lint passes/);
  assert.equal(run("--max-warnings", "0").status, 1);
  assert.equal(run("--max-warnings=0").status, 1);
  assert.equal(run("--max-warnings", "1").status, 0);
  assert.equal(run("--quiet").status, 0);
  assert.equal(run("--quiet", "--deny-warnings").status, 1);
  assert.equal(run("--quiet", "--max-warnings=0").status, 1);
});

test("warning limits are counted in the verdict", () => {
  const stale = { message: STALE_SUPPRESSIONS, severity: "error", filename: "", labels: [] };
  const warning = { message: "debugger", severity: "warning", filename: "b.ts", labels: [] };
  assert.equal(verdict({ status: 1, diagnostics: [stale, warning], denyWarnings: true }).exitCode, 1);
  assert.equal(verdict({ status: 1, diagnostics: [stale, warning], maxWarnings: 0 }).exitCode, 1);
  assert.equal(verdict({ status: 1, diagnostics: [stale, warning], maxWarnings: 1 }).exitCode, 0);
});
