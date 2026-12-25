import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { REQUIRED_CHECKS } from "./after-push.mjs";
import { repoRoot } from "./jobs.mjs";

const SHA = "a".repeat(40);
const BEFORE = "b".repeat(40);
const ZERO = "0".repeat(40);
const REPOSITORY = "owner/repo";
const RUNS = `/repos/${REPOSITORY}/actions/workflows/ci.yml/runs`;
const DISPATCH = `/repos/${REPOSITORY}/actions/workflows/ci.yml/dispatches`;

const queueRun = (over = {}) => ({ id: 7, event: "merge_group", head_sha: SHA, head_branch: "gh-readonly-queue/staging/pr-1-abc", ...over });
const green = REQUIRED_CHECKS.map((name) => ({ name, conclusion: "success" }));
const withCheck = (name, conclusion) => green.map((job) => (job.name === name ? { name, conclusion } : job));

async function push(t, { runs = [], jobs = green, answer = () => undefined, env = {} } = {}) {
  const dispatched = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { pathname, searchParams } = new URL(request.url, "http://localhost");
    const send = (status, value) => response.writeHead(status, { "content-type": "application/json" }).end(value && JSON.stringify(value));
    if (pathname === DISPATCH) dispatched.push(JSON.parse(body));
    const override = answer({ pathname, tries: dispatched.length });
    if (override) return send(...override);
    if (pathname === RUNS) {
      assert.equal(searchParams.get("head_sha"), SHA);
      return send(200, { workflow_runs: runs });
    }
    if (pathname === DISPATCH) return send(204);
    if (/\/actions\/runs\/\d+\/jobs$/.test(pathname)) return send(200, { jobs });
    return send(404, { message: "Not Found" });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const child = spawn(process.execPath, [path.join(repoRoot, "scripts/ci/after-push.mjs")], {
    env: {
      PATH: process.env.PATH,
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_SHA: SHA,
      GITHUB_REF_NAME: "staging",
      GITHUB_TOKEN: "token",
      PUSH_BEFORE: BEFORE,
      PUSH_FORCED: "false",
      DISPATCH_RETRY_MS: "1",
      ...env,
    },
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
  const [code] = await once(child, "close");
  return { code, output, dispatched };
}

const fullRun = [{ ref: "staging", inputs: { before: BEFORE } }];

test("a commit the merge queue tested does not run again", async (t) => {
  const result = await push(t, { runs: [queueRun()] });
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(result.dispatched, []);
  assert.match(result.output, /merge queue tested/);
});

test("a queue run whose optional jobs failed or still run counts as tested", async (t) => {
  const jobs = [...green, { name: "fuzz-a", conclusion: "failure" }, { name: "deploy", conclusion: null }];
  assert.deepEqual((await push(t, { runs: [queueRun()], jobs })).dispatched, []);
});

test("an admin merge past the queue runs full CI against the previous commit", async (t) => {
  const result = await push(t);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(result.dispatched, fullRun);
});

test("a first push has no previous commit to compare with and runs full CI", async (t) => {
  const result = await push(t, { runs: [queueRun()], env: { PUSH_BEFORE: ZERO } });
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(result.dispatched, [{ ref: "staging", inputs: { before: "" } }]);
});

test("a queue run that was not green on every required check runs full CI", async (t) => {
  const cases = REQUIRED_CHECKS.flatMap((name) => [
    ...["failure", "cancelled", "skipped", null].map((conclusion) => [name, withCheck(name, conclusion)]),
    [name, green.filter((job) => job.name !== name)],
  ]);
  await Promise.all(cases.map(async ([name, jobs]) => {
    const result = await push(t, { runs: [queueRun()], jobs });
    assert.deepEqual(result.dispatched, fullRun, name);
    assert.match(result.output, new RegExp(`not green on ${name}\\b`));
  }));
});

test("a queue run for another branch, commit or event does not count", async (t) => {
  const others = [
    { head_branch: "gh-readonly-queue/main/pr-1-abc" },
    { head_sha: BEFORE },
    { event: "pull_request" },
  ];
  for (const over of others) {
    assert.deepEqual((await push(t, { runs: [queueRun(over)] })).dispatched, fullRun, JSON.stringify(over));
  }
});

test("a forced push runs full CI even when the queue once tested the commit", async (t) => {
  assert.deepEqual((await push(t, { runs: [queueRun()], env: { PUSH_FORCED: "true" } })).dispatched, fullRun);
});

test("a failure to read the queue result runs full CI", async (t) => {
  const failures = [
    ({ pathname }) => pathname === RUNS && [500, { message: "oops" }],
    ({ pathname }) => pathname.endsWith("/jobs") && [403, { message: "rate limited" }],
    ({ pathname }) => pathname === RUNS && [200, { unexpected: true }],
  ];
  for (const answer of failures) {
    const result = await push(t, { runs: [queueRun()], answer });
    assert.equal(result.code, 0, result.output);
    assert.deepEqual(result.dispatched, fullRun);
    assert.match(result.output, /could not be read/);
  }
});

test("starting full CI is retried, and a push whose CI never started fails", async (t) => {
  const once500 = await push(t, { answer: ({ pathname, tries }) => pathname === DISPATCH && tries < 2 && [500] });
  assert.equal(once500.code, 0, once500.output);
  assert.equal(once500.dispatched.length, 2);
  const always500 = await push(t, { answer: ({ pathname }) => pathname === DISPATCH && [500] });
  assert.equal(always500.code, 1);
  assert.equal(always500.dispatched.length, 3);
  assert.match(always500.output, /full CI did not start/);
});

const workflow = async (name) => parse(await readFile(path.join(repoRoot, ".github/workflows", name), "utf8"), { merge: true });

test("ADR 0053: a push creates no check that shares a name with a required one", async () => {
  const ci = await workflow("ci.yml");
  assert.deepEqual(Object.keys(ci.on).toSorted(), ["merge_group", "pull_request", "workflow_dispatch"]);
  const afterPush = await workflow("after-push.yml");
  assert.deepEqual(Object.keys(afterPush.on), ["push"]);
  const names = Object.entries(afterPush.jobs).map(([id, job]) => job.name ?? id);
  assert.deepEqual(names.filter((name) => REQUIRED_CHECKS.includes(name)), []);
});

test("ADR 0053: the pushed branches and the queued branches are the same", async () => {
  const [ci, afterPush] = await Promise.all([workflow("ci.yml"), workflow("after-push.yml")]);
  assert.deepEqual(afterPush.on.push.branches, ci.on.merge_group.branches);
});

test("ADR 0053: every required check is a job in the CI workflow", async () => {
  const ci = await workflow("ci.yml");
  const names = Object.entries(ci.jobs).flatMap(([id, job]) => (job.name === "${{ matrix.job }}" ? job.strategy.matrix.job : [job.name ?? id]));
  assert.deepEqual(REQUIRED_CHECKS.filter((name) => !names.includes(name)), []);
});

test("ADR 0053: the comment ratchet compares a queued or pushed commit with the exact one before it", async () => {
  const ci = await workflow("ci.yml");
  const { env } = ci.jobs.ci.steps.find((step) => step.id === "run");
  const evaluate = (expression, { event, base = "", before = "" }) => {
    const github = { event_name: event, base_ref: base, event: { merge_group: event === "merge_group" ? { base_sha: BEFORE } : undefined } };
    const source = expression.replace(/^\$\{\{|\}\}$/g, "").replaceAll("github.event.merge_group.base_sha", "github.event.merge_group?.base_sha");
    const format = (template, value) => template.replace("{0}", value);
    return new Function("github", "inputs", "format", `return ${source}`)(github, { before }, format);
  };
  const resolved = (context) => [evaluate(env.COMMENT_RATCHET_BASE, context), evaluate(env.COMMENT_RATCHET_MODE, context)];
  assert.deepEqual(resolved({ event: "pull_request", base: "main" }), ["origin/main", "merge-base"]);
  assert.deepEqual(resolved({ event: "merge_group" }), [BEFORE, "exact"]);
  assert.deepEqual(resolved({ event: "workflow_dispatch", before: BEFORE }), [BEFORE, "exact"]);
  assert.deepEqual(resolved({ event: "workflow_dispatch" }), ["origin/staging", "merge-base"]);
});

test("ADR 0053: the caches CI restores are saved under the same keys", async () => {
  const [ci, afterPush, setup] = await Promise.all([
    workflow("ci.yml"),
    workflow("after-push.yml"),
    readFile(path.join(repoRoot, ".github/actions/setup/action.yml"), "utf8").then(parse),
  ]);
  const restores = ci.jobs.ci.steps.filter((step) => /^actions\/cache(\/restore)?@/.test(step.uses ?? "")).map((step) => step.with);
  const saver = afterPush.jobs["save-caches"].steps;
  assert.equal(restores.length, 2);
  for (const { key, path: cachePath } of restores) {
    const match = saver.find((step) => step.with?.key === key);
    assert.equal(match?.with.path, cachePath, key);
    assert.ok(saver.some((step) => step.uses?.startsWith("actions/cache/save@") && step.with.key === `\${{ steps.${match.id}.outputs.cache-primary-key }}`), key);
  }
  const modules = setup.runs.steps.find((step) => step.id === "modules").with.path;
  assert.equal(saver.find((step) => step.with?.key === "${{ steps.setup.outputs.modules-key }}").with.path, modules);
  assert.ok(saver.some((step) => step.with?.key === "${{ steps.setup.outputs.store-key }}"));
});

test("a push saves every cache CI reads, under the same paths and keys", async () => {
  const cachesRead = async (file) => {
    const { jobs } = parse(await readFile(path.join(repoRoot, ".github/workflows", file), "utf8"), { merge: true });
    const steps = Object.values(jobs).flatMap((job) => job.steps);
    const reads = steps
      .filter(({ uses }) => /^actions\/cache(\/restore)?@/.test(uses ?? ""))
      .map((step) => JSON.stringify([step.with.path.trim().split(/\s+/), step.with.key, step.with["restore-keys"]]));
    return { reads: [...new Set(reads)].sort(), steps };
  };
  const ci = await cachesRead("ci.yml");
  const afterPush = await cachesRead("after-push.yml");
  assert.notEqual(ci.reads.length, 0);
  assert.deepEqual(afterPush.reads, ci.reads);
  for (const [cache, command] of [["next-cache", "pnpm -C apps/web run build"], ["comment-parsers", "pnpm comments:tools"]]) {
    assert.ok(afterPush.steps.some(({ run, if: when }) => run === command && when.includes(`steps.${cache}.`)), command);
  }
  assert.ok(ci.steps.some(({ run }) => run === "pnpm comments:tools"));
});
