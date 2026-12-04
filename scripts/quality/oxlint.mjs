#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const STALE_SUPPRESSIONS = "There are suppressions that do not occur anymore.";

export const oxlintBin = (fromDir) =>
  path.join(path.dirname(createRequire(path.join(fromDir, "package.json")).resolve("oxlint/package.json")), "bin", "oxlint");

export const runOxlint = (
  args,
  { cwd = process.cwd(), bin = oxlintBin(fileURLToPath(new URL(".", import.meta.url))), stdio = "pipe", env = process.env } = {},
) => spawnSync(process.execPath, [bin, ...args], { cwd, stdio, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const isStale = (diagnostic) => diagnostic.filename === "" && diagnostic.message === STALE_SUPPRESSIONS;

export const verdict = ({ status, signal = null, error = null, diagnostics, denyWarnings = false, maxWarnings = Infinity }) => {
  const findings = diagnostics.filter((diagnostic) => !isStale(diagnostic));
  const stale = findings.length < diagnostics.length;
  const errors = findings.filter((diagnostic) => diagnostic.severity === "error").length;
  const warnings = findings.filter((diagnostic) => diagnostic.severity === "warning").length;
  const finished = error === null && signal === null && (status === 0 || status === 1);
  const unexplained = status !== 0 && errors === 0 && !stale;
  const tooManyWarnings = (denyWarnings && warnings > 0) || warnings > maxWarnings;
  return { findings, stale, warnings, tooManyWarnings, exitCode: !finished || errors > 0 || unexplained || tooManyWarnings ? 1 : 0 };
};

export const warningLimits = (args) => {
  const at = args.findIndex((arg) => arg === "--max-warnings" || arg.startsWith("--max-warnings="));
  const raw = at === -1 ? undefined : args[at].includes("=") ? args[at].split("=")[1] : args[at + 1];
  return { denyWarnings: args.includes("--deny-warnings"), maxWarnings: raw === undefined ? Infinity : Number(raw) };
};

export const lint = (args, options = {}) => {
  const quiet = args.includes("--quiet");
  const result = runOxlint([...args.filter((arg) => arg !== "--quiet"), "--format=json"], options);
  if (result.error || result.signal) {
    process.stderr.write(result.stderr ?? "");
    console.error(`oxlint did not finish: ${result.error?.message ?? `stopped by ${result.signal}`}`);
    return 2;
  }
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    return result.status || 2;
  }
  process.stderr.write(result.stderr);
  const { findings, stale, warnings, tooManyWarnings, exitCode } = verdict({
    status: result.status,
    signal: result.signal,
    error: result.error ?? null,
    diagnostics: report.diagnostics,
    ...warningLimits(args),
  });
  const shown = quiet ? findings.filter((diagnostic) => diagnostic.severity === "error") : findings;
  if (shown.length > 0) runOxlint(args, { ...options, stdio: "inherit" });
  else if (!tooManyWarnings) console.log(`oxlint: no problems in ${report.number_of_files} files with ${report.number_of_rules} rules.`);
  if (tooManyWarnings) console.error(`oxlint: ${warnings} warning(s) exceed the --deny-warnings or --max-warnings limit.`);
  if (stale) {
    const verdictNote = exitCode === 0 ? " Lint passes;" : "";
    console.log(`oxlint: oxlint-suppressions.json has entries that no longer occur.${verdictNote} \`pnpm comments:prune\` lowers them.`);
  }
  return exitCode;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = lint(process.argv.slice(2));
