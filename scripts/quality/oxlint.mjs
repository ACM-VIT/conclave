#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const STALE_SUPPRESSIONS = "There are suppressions that do not occur anymore.";

export const oxlintBin = (fromDir) =>
  path.join(path.dirname(createRequire(path.join(fromDir, "package.json")).resolve("oxlint/package.json")), "bin", "oxlint");

export const runOxlint = (args, { cwd = process.cwd(), bin = oxlintBin(fileURLToPath(new URL(".", import.meta.url))), stdio = "pipe" } = {}) =>
  spawnSync(process.execPath, [bin, ...args], { cwd, stdio, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const isStale = (diagnostic) => diagnostic.filename === "" && diagnostic.message === STALE_SUPPRESSIONS;

export const verdict = ({ status, diagnostics }) => {
  const findings = diagnostics.filter((diagnostic) => !isStale(diagnostic));
  const stale = findings.length < diagnostics.length;
  const errors = findings.filter((diagnostic) => diagnostic.severity === "error").length;
  const unexplained = status !== 0 && errors === 0 && !stale;
  return { findings, stale, exitCode: errors > 0 || unexplained ? 1 : 0 };
};

export const lint = (args, options = {}) => {
  const result = runOxlint([...args, "--format=json"], options);
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    return result.status || 2;
  }
  process.stderr.write(result.stderr);
  const { findings, stale, exitCode } = verdict({ status: result.status, diagnostics: report.diagnostics });
  if (findings.length > 0) runOxlint(args, { ...options, stdio: "inherit" });
  else console.log(`oxlint: no problems in ${report.number_of_files} files with ${report.number_of_rules} rules.`);
  if (stale) {
    console.log("oxlint: oxlint-suppressions.json has entries that no longer occur. Lint passes; `pnpm comments:prune` lowers them.");
  }
  return exitCode;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = lint(process.argv.slice(2));
