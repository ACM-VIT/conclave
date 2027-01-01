import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { expandScript, jobs, leafKey, repoRoot, runStepProblems, taskName, workspacePackages } from "./jobs.mjs";

const ciTasks = Object.entries(jobs).flatMap(([job, spec]) =>
  [...(spec.before ?? []), ...spec.tasks].map((task) => ({ job, task })),
);

test("CI runs every step of pnpm check and pnpm build", () => {
  const packages = workspacePackages();
  const covered = new Set(ciTasks.map(({ task }) => leafKey(task)));
  const local = [...expandScript(".", "check", [], packages), ...expandScript(".", "build", [], packages)];
  const missing = local.filter((leaf) => !covered.has(leafKey(leaf))).map(taskName);
  assert.deepEqual(missing, [], "add these to a job in scripts/ci/jobs.mjs");
});

test("no step runs in two CI jobs", () => {
  const seen = new Map();
  const duplicates = [];
  for (const { job, task } of ciTasks) {
    const key = leafKey(task);
    if (seen.has(key)) duplicates.push(`${taskName(task)} in ${seen.get(key)} and ${job}`);
    seen.set(key, job);
  }
  assert.deepEqual(duplicates, []);
});

test("every CI task names a script that exists", () => {
  const { scriptsByDir } = workspacePackages();
  const unknown = ciTasks
    .filter(({ task }) => task.script && scriptsByDir.get(task.dir)?.[task.script] === undefined)
    .map(({ task }) => taskName(task));
  assert.deepEqual(unknown, []);
});

test("every job has a budget", () => {
  for (const [name, spec] of Object.entries(jobs)) {
    assert.ok(Number.isFinite(spec.budgetSeconds) && spec.budgetSeconds > 0, `${name} has no budget`);
  }
});

test("both SFU unit shards and the full app room model have separate runners", async () => {
  const workflow = parse(await readFile(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  assert.deepEqual(jobs["test-sfu"]?.tasks, [{ dir: "packages/sfu", script: "test:unit", args: ["--shard=1/2"] }]);
  assert.deepEqual(jobs["test-sfu-b"]?.tasks, [{ dir: "packages/sfu", script: "test:unit", args: ["--shard=2/2"] }]);
  assert.deepEqual(jobs["test-sfu-app-model"]?.tasks, [{ dir: "packages/sfu", script: "test:apps-room-model" }]);
  assert.equal(workflow.jobs["test-sfu"].env.CI_JOB, "test-sfu");
  assert.equal(workflow.jobs["test-sfu-b"].env.CI_JOB, "test-sfu-b");
  assert.equal(workflow.jobs["test-sfu-app-model"].env.CI_JOB, "test-sfu-app-model");
});

test("the unit runner includes both web shards without ignoring failures", async () => {
  const workflow = parse(await readFile(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  const runner = workflow.jobs["test-unit"];
  assert.equal(runner.env.CI_JOB, "${{ matrix.job }}");
  assert.equal(runner.strategy["fail-fast"], false);
  assert.deepEqual(runner.strategy.matrix.job, ["test", "test-web-unit-b", "test-packages"]);
  assert.deepEqual(jobs.test.tasks, [{ dir: "apps/web", script: "test:unit-a" }]);
  assert.deepEqual(jobs["test-web-unit-b"].tasks, [{ dir: "apps/web", script: "test:unit-b" }]);
  assert.deepEqual(
    jobs["test-packages"].tasks.map(({ dir }) => dir),
    ["packages/shared-browser", "packages/meeting-core", "packages/ai"],
  );
  assert.deepEqual(runStepProblems(runner), []);
});

test("the full transcript oracle has its own runner", async () => {
  const workflow = parse(await readFile(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  assert.deepEqual(jobs["test-transcript-oracle"]?.tasks, [
    { dir: "apps/web", script: "test:transcript-oracle" },
  ]);
  assert.equal(workflow.jobs["test-transcript-oracle"].env.CI_JOB, "test-transcript-oracle");
});

test("the required test check fails unless every test runner succeeds", async () => {
  const workflow = parse(await readFile(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  const gate = workflow.jobs["test-result"];
  assert.equal(gate?.name, "test");
  assert.deepEqual(gate.needs, ["test-unit", "test-sfu", "test-sfu-b", "test-transcript-oracle", "test-backup", "test-sfu-app-model", "test-deploy-fuzz"]);
  assert.equal(gate.if, "${{ always() }}");
  assert.equal("continue-on-error" in gate, false);
  assert.equal(gate.steps.length, 1);
  const [step] = gate.steps;
  assert.equal("if" in step || "continue-on-error" in step, false);
  assert.deepEqual(step.env, {
    TEST_UNIT_RESULT: "${{ needs.test-unit.result }}",
    TEST_SFU_RESULT: "${{ needs.test-sfu.result }}",
    TEST_SFU_B_RESULT: "${{ needs.test-sfu-b.result }}",
    TEST_TRANSCRIPT_ORACLE_RESULT: "${{ needs.test-transcript-oracle.result }}",
    TEST_BACKUP_RESULT: "${{ needs.test-backup.result }}",
    TEST_SFU_APP_MODEL_RESULT: "${{ needs.test-sfu-app-model.result }}",
    TEST_DEPLOY_FUZZ_RESULT: "${{ needs.test-deploy-fuzz.result }}",
  });
  const names = Object.keys(step.env);
  const allPassed = Object.fromEntries(names.map((name) => [name, "success"]));
  const combinations = [
    allPassed,
    ...names.flatMap((name) => ["failure", "cancelled", "skipped"].map((status) => ({ ...allPassed, [name]: status }))),
  ];
  for (const resultEnv of combinations) {
    const check = spawnSync("bash", ["-ec", step.run], { env: { ...process.env, ...resultEnv } });
    assert.ifError(check.error);
    const statuses = Object.values(resultEnv);
    assert.equal(check.status, statuses.every((status) => status === "success") ? 0 : 1, JSON.stringify(resultEnv));
  }
});

test("test budgets always start with the run step", async () => {
  const bin = await mkdtemp(path.join(tmpdir(), "ci-test-clock-"));
  try {
    await writeFile(path.join(bin, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    for (const job of ["test", "test-web-unit-b", "test-packages", "test-sfu", "test-sfu-b", "test-sfu-app-model"]) {
      for (const miss of [false, true]) {
        const result = spawnSync(process.execPath, ["scripts/ci/run.mjs", job], {
          cwd: repoRoot,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: [bin, process.env.PATH].join(path.delimiter),
            CI_JOB_STARTED_AT: "1",
            CI_BUDGET_FROM: miss ? "setup ended, as node_modules missed the cache" : "",
            GITHUB_STEP_SUMMARY: "",
          },
        });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, new RegExp(`### ${job}: all passed, [\\d.]+s since the start of the run step, budget 110s`));
      }
    }
  } finally {
    await rm(bin, { recursive: true, force: true });
  }
});

test("the workflow runs every job in scripts/ci/jobs.mjs and never skips one", async () => {
  const workflow = parse(await readFile(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  const runners = [
    workflow.jobs.ci,
    workflow.jobs["test-unit"],
    workflow.jobs["test-sfu"],
    workflow.jobs["test-sfu-b"],
    workflow.jobs["test-transcript-oracle"],
    workflow.jobs["test-backup"],
    workflow.jobs["test-sfu-app-model"],
    workflow.jobs["test-deploy-fuzz"],
  ];
  const matrix = runners.flatMap((job) => job.strategy?.matrix.job ?? [job.env.CI_JOB]);
  assert.equal(workflow.jobs.ci.env.CI_JOB, "${{ matrix.job }}");
  assert.deepEqual(matrix.toSorted(), Object.keys(jobs).toSorted());
  for (const runner of runners) assert.deepEqual(runStepProblems(runner), []);
});

test("the three fuzz jobs run seeds 1 to 200 between them, each once, and one runs the fixed cases", async () => {
  const { scripts } = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
  const commands = Object.entries(jobs).filter(([job]) => job.startsWith("fuzz-")).map(([, { tasks }]) => scripts[tasks[0].script]);
  const seeds = commands.flatMap((command) => {
    const [, first, runs] = /^DEPLOY_FUZZ_SEED=(\d+) DEPLOY_FUZZ_RUNS=(\d+) node --test /.exec(command).map(Number);
    return Array.from({ length: runs }, (_, index) => first + index);
  });
  assert.deepEqual(seeds.toSorted((a, b) => a - b), Array.from({ length: 200 }, (_, index) => index + 1));
  assert.equal(commands.filter((command) => !command.includes("--test-name-pattern")).length, 1);
});

test("a pass marker is uploaded only from the run step's own output, after it", async () => {
  const workflow = parse(await readFile(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  const { steps, permissions } = workflow.jobs["test-deploy-fuzz"];
  const uploads = steps.filter(({ uses }) => uses?.startsWith("actions/upload-artifact@"));
  assert.equal(uploads.length, 1);
  assert.ok(steps.indexOf(uploads[0]) > steps.findIndex(({ id }) => id === "run"));
  assert.equal(uploads[0].if, "steps.run.outputs.pass-marker != ''");
  assert.equal(uploads[0].with.name, "${{ steps.run.outputs.pass-marker }}");
  assert.equal(uploads[0].with.path, "${{ steps.run.outputs.pass-marker-file }}");
  assert.deepEqual(permissions, { contents: "read", actions: "read" });
});

test("the workflow guard rejects a run step that can be skipped or ignored", () => {
  const job = (step) => parse(`jobs:\n  ci:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v7\n${step}\n      - run: echo after\n`).jobs.ci;
  const run = 'run: node scripts/ci/run.mjs "$CI_JOB"';
  assert.deepEqual(runStepProblems(job(`      - id: run\n        ${run}`)), []);
  assert.deepEqual(runStepProblems(job(`      - if: github.event_name == 'push'\n        ${run}`)), ["the run step has an if"]);
  assert.deepEqual(runStepProblems(job(`      - id: run\n        ${run}\n        if: false`)), ["the run step has an if"]);
  assert.deepEqual(runStepProblems(job(`      - id: run\n        continue-on-error: true\n        ${run}`)), ["the run step has continue-on-error"]);
  assert.deepEqual(runStepProblems(job(`      - continue-on-error: true\n        ${run}`)), ["the run step has continue-on-error"]);
  assert.deepEqual(runStepProblems(job(`      - id: run\n        ${run}\n        env:\n          CI_JOB: lint`)), ["the run step overrides the configured CI job"]);
  assert.deepEqual(runStepProblems({ ...job(`      - ${run}`), "continue-on-error": true }), ["the ci job has a job-level if or continue-on-error"]);
  assert.deepEqual(runStepProblems(job("      - run: echo nothing")), ["expected one step running scripts/ci/run.mjs, found 0"]);
  const exact = "the run step must select only the configured CI job";
  assert.deepEqual(runStepProblems(job(`      - ${run}`)), []);
  assert.deepEqual(runStepProblems(job("      - id: run\n        run: node scripts/ci/run.mjs lint")), [exact]);
  assert.deepEqual(runStepProblems(job(`      - id: run\n        ${run} || true`)), [exact]);
  assert.deepEqual(runStepProblems(job(`      - id: run\n        ${run}; exit 0`)), [exact]);
  assert.deepEqual(runStepProblems(job("      - run: node scripts/ci/run.mjs")), [exact]);
});

test("pre and post hooks of an expanded script are CI steps too", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ci-jobs-"));
  try {
    await mkdir(path.join(root, "apps"), { recursive: true });
    await mkdir(path.join(root, "packages/sfu"), { recursive: true });
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      scripts: {
        precheck: "node pre.js",
        check: "pnpm run lint && pnpm -C packages/sfu run test",
        postcheck: "pnpm -C packages/sfu run fixtures",
        lint: "oxlint .",
        prelint: "node leaf-hook.js",
      },
    }));
    await writeFile(path.join(root, "packages/sfu/package.json"), JSON.stringify({
      name: "sfu",
      scripts: { pretest: "node t.js", test: "pnpm run unit", unit: "vitest", fixtures: "tsx f.ts" },
    }));
    const leaves = expandScript(".", "check", [], workspacePackages(root)).map(taskName);
    assert.deepEqual(leaves, ["precheck", "lint", "packages/sfu pretest", "packages/sfu unit", "packages/sfu fixtures"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("pnpm filters, -C and missing scripts expand the way pnpm runs them", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ci-jobs-"));
  try {
    await mkdir(path.join(root, "apps/web"), { recursive: true });
    await mkdir(path.join(root, "packages/sfu"), { recursive: true });
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      scripts: {
        mixed: "pnpm -C apps/web --filter=sfu run fixtures",
        none: "pnpm --filter web --filter sfu run absent",
      },
    }));
    await writeFile(path.join(root, "apps/web/package.json"), JSON.stringify({ name: "web", scripts: {} }));
    await writeFile(path.join(root, "packages/sfu/package.json"), JSON.stringify({ name: "sfu", scripts: { fixtures: "tsx f.ts" } }));
    const packages = workspacePackages(root);
    assert.deepEqual(expandScript(".", "mixed", [], packages).map(taskName), ["packages/sfu fixtures"]);
    assert.throws(() => expandScript(".", "none", [], packages), /no selected package has a "absent" script/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a step added to pnpm check that CI does not run is reported", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ci-jobs-"));
  try {
    await mkdir(path.join(root, "apps/web"), { recursive: true });
    await mkdir(path.join(root, "packages/sfu"), { recursive: true });
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      scripts: {
        check: "pnpm run lint && pnpm --filter web --filter sfu run typecheck && pnpm -C packages/sfu run fixtures --check",
        lint: "oxlint . && konsistent",
      },
    }));
    await writeFile(path.join(root, "apps/web/package.json"), JSON.stringify({ name: "web", scripts: { typecheck: "tsc" } }));
    await writeFile(path.join(root, "packages/sfu/package.json"), JSON.stringify({ name: "sfu", scripts: { fixtures: "tsx f.ts" } }));
    const leaves = expandScript(".", "check", [], workspacePackages(root)).map(taskName);
    assert.deepEqual(leaves, ["lint", "apps/web typecheck", "packages/sfu fixtures --check"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the backup suite runs with its dependency install and is required by the test check", async () => {
  const workflow = parse(await readFile(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  const assignment = ciTasks.filter(({ task }) => task.script === "test:backup").map(({ job }) => job);
  assert.deepEqual(assignment, ["test-backup"]);
  const runner = workflow.jobs["test-backup"];
  assert.equal(runner?.env.CI_JOB, "test-backup");
  const installs = runner.steps.filter(({ run }) => run?.includes("apt-get install"));
  assert.equal(installs.length, 1);
  assert.equal(installs[0].if, "env.CI_JOB == 'test-backup'");
  for (const tool of ["age", "psmisc", "redis-server"]) assert.ok(installs[0].run.includes(tool));
  const gate = workflow.jobs["test-result"];
  assert.ok(gate.needs.includes("test-backup"));
  assert.equal(gate.steps[0].env.TEST_BACKUP_RESULT, "${{ needs.test-backup.result }}");
  assert.match(gate.steps[0].run, /"\$TEST_BACKUP_RESULT" = success/);
});
