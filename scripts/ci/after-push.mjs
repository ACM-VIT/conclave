import { appendFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const REQUIRED_CHECKS = ["lint", "typecheck", "test", "build", "checks"];

const WORKFLOW = "ci.yml";
const NO_COMMIT = /^0*$/;
const REQUEST_TIMEOUT_MS = 20_000;
const DISPATCH_ATTEMPTS = 3;

export const githubApi = ({ url, repository, token }) => async (endpoint, { method = "GET", body } = {}) => {
  const response = await fetch(`${url}/repos/${repository}/${endpoint}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      ...(body && { "content-type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${endpoint} answered ${response.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : undefined;
};

const missingChecks = (queueJobs) =>
  REQUIRED_CHECKS.filter((name) => {
    const found = queueJobs.filter((job) => job.name === name);
    return found.length === 0 || found.some((job) => job.conclusion !== "success");
  });

export async function reasonForFullRun(push, api) {
  if (push.forced) return "the push was forced";
  if (NO_COMMIT.test(push.before)) return "the push has no previous commit";
  try {
    const { workflow_runs: runs } = await api(`actions/workflows/${WORKFLOW}/runs?head_sha=${push.sha}&event=merge_group&per_page=100`);
    const queueRuns = runs.filter(
      (run) => run.event === "merge_group" && run.head_sha === push.sha && run.head_branch.startsWith(`gh-readonly-queue/${push.branch}/`),
    );
    if (queueRuns.length === 0) return "the merge queue did not test this commit";
    for (const run of queueRuns) {
      const { jobs } = await api(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
      const missing = missingChecks(jobs);
      if (missing.length > 0) return `a merge queue run was not green on ${missing.join(", ")}`;
    }
    return undefined;
  } catch (error) {
    return `the merge queue result could not be read (${error.message})`;
  }
}

export async function startFullRun(push, api, { attempts = DISPATCH_ATTEMPTS, waitMs = 5_000 } = {}) {
  const body = { ref: push.branch, inputs: { before: NO_COMMIT.test(push.before) ? "" : push.before } };
  for (let attempt = 1; ; attempt += 1) {
    try {
      await api(`actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body });
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      await sleep(waitMs);
    }
  }
}

async function main(env) {
  const push = { sha: env.GITHUB_SHA, branch: env.GITHUB_REF_NAME, before: env.PUSH_BEFORE ?? "", forced: env.PUSH_FORCED === "true" };
  const api = githubApi({ url: env.GITHUB_API_URL, repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN });
  const say = (line) => {
    console.log(line);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  const reason = await reasonForFullRun(push, api);
  if (!reason) {
    say(`The merge queue tested ${push.sha} with ${REQUIRED_CHECKS.join(", ")} green, so CI does not run again.`);
    return;
  }
  say(`Starting full CI on ${push.branch}: ${reason}.`);
  await startFullRun(push, api, { waitMs: Number(env.DISPATCH_RETRY_MS ?? 5_000) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.env).catch((error) => {
    console.error(`::error title=full CI did not start::${error.message}. Start the CI workflow on this branch by hand.`);
    process.exitCode = 1;
  });
}
