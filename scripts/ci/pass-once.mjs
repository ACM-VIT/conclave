import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { repoRoot, taskCommand } from "./jobs.mjs";

const filesUnder = (root, entry) => {
  const file = path.join(root, entry);
  if (!statSync(file).isDirectory()) return [entry];
  return readdirSync(file).toSorted().flatMap((name) => filesUnder(root, path.posix.join(entry, name)));
};

function scriptsOnly(job, root) {
  const { packageManager, scripts } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const used = {};
  for (const { dir, script } of job.tasks) {
    if (dir !== "." || typeof scripts[script] !== "string") throw new Error(`"${script}" in ${dir} is not a script of the root package`);
    for (const name of [`pre${script}`, script, `post${script}`]) if (scripts[name] !== undefined) used[name] = scripts[name];
  }
  return `${JSON.stringify({ private: true, packageManager, scripts: used }, null, 2)}\n`;
}

export function inputsOf(job, root = repoRoot) {
  const files = [...new Set(job.passOnce.flatMap((entry) => filesUnder(root, entry)))].toSorted();
  return new Map([
    ["package.json", { mode: 0o644, content: Buffer.from(scriptsOnly(job, root)) }],
    ...files.map((file) => [file, { mode: statSync(path.join(root, file)).mode & 0o777, content: readFileSync(path.join(root, file)) }]),
  ]);
}

export function writeInputs(inputs, dir) {
  for (const [file, { mode, content }] of inputs) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content, { mode });
  }
}

export function markerName(jobName, job, inputs, env = process.env) {
  if (!env.ImageOS || !env.ImageVersion) throw new Error("the runner does not name its image");
  const hash = createHash("sha256");
  const add = (value) => hash.update(`${Buffer.byteLength(value)}:`).update(value);
  for (const part of [process.version, process.platform, process.arch, env.ImageOS, env.ImageVersion, ...job.tasks.map(taskCommand)]) add(part);
  for (const [file, { mode, content }] of inputs) {
    add(file);
    add(String(mode));
    add(content);
  }
  return `passed-${jobName}-${hash.digest("hex")}`;
}

export async function earlierPass(name, env = process.env) {
  const { GITHUB_API_URL, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_REPOSITORY_ID, CI_MARKER_TOKEN } = env;
  if (!GITHUB_REPOSITORY_ID || !CI_MARKER_TOKEN) throw new Error("no access to the repository's markers");
  const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/artifacts?per_page=100&name=${name}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${CI_MARKER_TOKEN}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const { artifacts } = await response.json();
  const marker = artifacts.find((artifact) =>
    artifact.name === name &&
    artifact.expired === false &&
    String(artifact.workflow_run.repository_id) === GITHUB_REPOSITORY_ID &&
    String(artifact.workflow_run.head_repository_id) === GITHUB_REPOSITORY_ID,
  );
  return marker ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${marker.workflow_run.id}` : null;
}
