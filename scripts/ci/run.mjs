import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { jobs, repoRoot, taskCommand, taskName } from "./jobs.mjs";
import { earlierPass, inputsOf, markerName, writeInputs } from "./pass-once.mjs";

const jobName = process.argv[2];
const job = jobs[jobName];
if (!job) {
  console.error(`usage: node scripts/ci/run.mjs <${Object.keys(jobs).join("|")}>`);
  process.exit(2);
}

const startedAt = performance.now();
const jobStartedAt = job.budgetFrom === "run" ? 0 : Number(process.env.CI_JOB_STARTED_AT);
const setupMs = jobStartedAt ? Date.now() - jobStartedAt : 0;
const budgetFrom = jobStartedAt
  ? process.env.CI_BUDGET_FROM ?? "the job's first step"
  : "the start of the run step";
const github = process.env.GITHUB_ACTIONS === "true";
const parallelism = availableParallelism();
if (github) console.log(`Runner CPUs available to Node: ${parallelism}`);

const { CI_MARKER_TOKEN: _markerToken, ...taskEnv } = process.env;
const ownFolders = [];
const ownFolder = (parent) => {
  const folder = mkdtempSync(path.join(parent, "ci-"));
  ownFolders.push(folder);
  return folder;
};
process.on("exit", () => {
  for (const folder of ownFolders) rmSync(folder, { recursive: true, force: true });
});

const folderInMemory = () => {
  try {
    const folder = ownFolder("/dev/shm");
    const helper = path.join(folder, "helper");
    writeFileSync(helper, "#!/bin/sh\n", { mode: 0o755 });
    execFileSync(helper);
    rmSync(helper);
    return folder;
  } catch (error) {
    console.log(`Test files stay on the disk, as /dev/shm cannot hold them: ${error.message}`);
  }
};
if (job.tmpInMemory && github && process.platform === "linux") taskEnv.TMPDIR = folderInMemory() ?? tmpdir();

let workRoot = repoRoot;
let marker = null;
if (job.passOnce) {
  const inputs = inputsOf(job);
  workRoot = ownFolder(tmpdir());
  writeInputs(inputs, workRoot);
  try {
    marker = markerName(jobName, job, inputs);
    const passedIn = await earlierPass(marker);
    if (passedIn) {
      const line = `### ${jobName}: already passed on the same ${inputs.size} files and toolchain in ${passedIn}`;
      console.log(`\n${line}\n${marker}`);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
      process.exit(0);
    }
    console.log(`No earlier pass for ${marker}, so ${jobName} runs.`);
  } catch (error) {
    console.log(`Could not look for an earlier pass, so ${jobName} runs: ${error.message}`);
  }
}

function run(task) {
  const command = taskCommand(task);
  const began = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: workRoot, shell: true, env: { ...taskEnv, FORCE_COLOR: "1" } });
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (error) => chunks.push(Buffer.from(`${error.stack ?? error}\n`)));
    child.on("close", (code, signal) => {
      resolve({
        name: taskName(task),
        command,
        code: code ?? 1,
        signal,
        seconds: (Date.now() - began) / 1000,
        output: Buffer.concat(chunks).toString(),
      });
    });
  });
}

function report(result) {
  const status = result.code === 0 ? "ok" : `FAILED (${result.signal ?? `exit ${result.code}`})`;
  const title = `${result.name}: ${status} in ${result.seconds.toFixed(1)}s`;
  if (github) console.log(`::group::${title}`);
  else console.log(`\n=== ${title}`);
  console.log(`$ ${result.command}`);
  process.stdout.write(result.output);
  if (result.output && !result.output.endsWith("\n")) process.stdout.write("\n");
  if (github) console.log("::endgroup::");
}

async function runAll(tasks, limit) {
  const queue = [...tasks];
  const results = [];
  const worker = async () => {
    for (let task = queue.shift(); task; task = queue.shift()) {
      const result = await run(task);
      report(result);
      results.push(result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

const results = [];
for (const task of job.before ?? []) {
  const result = await run(task);
  report(result);
  results.push(result);
}
if (results.every((result) => result.code === 0)) {
  const limit = Math.max(1, Math.floor(Number(process.env.CI_TASK_CONCURRENCY) || parallelism));
  results.push(...(await runAll(job.tasks, limit)));
}

const elapsed = (setupMs + performance.now() - startedAt) / 1000;
const failures = results.filter((result) => result.code !== 0);
const overBudget = elapsed > job.budgetSeconds;
const skipped = job.tasks.length + (job.before?.length ?? 0) - results.length;

const problems = [
  failures.length && `${failures.length} failed`,
  skipped && `${skipped} did not start`,
  overBudget && "over budget",
].filter(Boolean);
const verdict = problems.length ? problems.join(", ") : "all passed";
const lines = [
  `### ${jobName}: ${verdict}, ${elapsed.toFixed(1)}s since ${budgetFrom}, budget ${job.budgetSeconds}s`,
  "",
  "| task | result | seconds |",
  "| --- | --- | ---: |",
  ...results
    .sort((a, b) => b.seconds - a.seconds)
    .map((result) => `| ${result.name} | ${result.code === 0 ? "ok" : "FAILED"} | ${result.seconds.toFixed(1)} |`),
];
if (skipped) lines.push("", `${skipped} tasks did not start because a setup task failed.`);
console.log(`\n${lines.join("\n")}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);

for (const failure of failures) {
  const message = `${failure.name} failed (${failure.signal ?? `exit ${failure.code}`}): ${failure.command}`;
  console.log(github ? `::error title=${jobName}::${message}` : `FAILED ${message}`);
}
if (overBudget) {
  const message = `${jobName} took ${elapsed.toFixed(1)}s, over its ${job.budgetSeconds}s budget in scripts/ci/jobs.mjs`;
  console.log(github ? `::error title=${jobName} budget::${message}` : `OVER BUDGET ${message}`);
}
process.exitCode = failures.length || overBudget || skipped ? 1 : 0;
if (marker && process.exitCode === 0 && process.env.GITHUB_OUTPUT) {
  const file = path.join(process.env.RUNNER_TEMP ?? tmpdir(), `${jobName}.passed.txt`);
  writeFileSync(file, `${marker}\n${lines.join("\n")}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, `pass-marker=${marker}\npass-marker-file=${file}\n`);
}
