import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CONVENTIONAL = /^(feat|fix|chore|test|refactor|docs|perf|ci|build|style|revert)(\/[a-z0-9-]+)?(\([^)\s]+\))?!?: \S/;

export const badSubjects = (subjects) => subjects.filter((subject) => !CONVENTIONAL.test(subject));

export const parseCommits = (out) => {
  const parts = out.split("\0");
  const commits = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const hash = parts[index].trim();
    if (hash) commits.push({ hash, subject: parts[index + 1] });
  }
  return commits;
};

export const shallowCommitsInRange = (rangeHashes, shallowHashes) => rangeHashes.filter((hash) => shallowHashes.has(hash));

export const commitRange = (argv, env) => {
  if (argv[0]) return { base: argv[0], head: argv[1] ?? "HEAD" };
  if (env.GITHUB_EVENT_NAME === "pull_request" && env.GITHUB_BASE_REF) return { base: `origin/${env.GITHUB_BASE_REF}`, head: "HEAD" };
  return null;
};

const main = () => {
  const range = commitRange(process.argv.slice(2), process.env);
  if (!range) {
    console.log("commit messages: not a pull request, skipped");
    return;
  }
  const { base, head } = range;
  const git = (args) => execFileSync("git", args, { encoding: "utf8" });
  if (git(["rev-parse", "--is-shallow-repository"]).trim() === "true") {
    const shallowFile = git(["rev-parse", "--git-path", "shallow"]).trim();
    const shallow = new Set(existsSync(shallowFile) ? readFileSync(shallowFile, "utf8").split("\n").filter(Boolean) : []);
    const unshallow = (where) => {
      console.error(`commit messages: this clone is shallow and ${where}, so commits in ${base}..${head} cannot all be checked. Run \`git fetch --unshallow\` and check again.`);
      process.exit(1);
    };
    const hasBase = spawnSync("git", ["cat-file", "-e", `${base}^{commit}`]).status === 0;
    if (!hasBase) unshallow(`does not have ${base}`);
    const cut = shallowCommitsInRange(git(["rev-list", `${base}..${head}`]).split("\n").filter(Boolean), shallow);
    if (cut.length > 0) unshallow(`its history stops at ${cut.map((hash) => hash.slice(0, 12)).join(", ")}`);
  }
  const out = git(["log", "-z", "--no-merges", "--format=%H%x00%s", `${base}..${head}`]);
  const bad = parseCommits(out).filter(({ subject }) => badSubjects([subject]).length > 0);
  if (bad.length > 0) {
    const lines = bad.map(({ hash, subject }) => `  ${hash.slice(0, 12)} ${subject || "(empty subject)"}`);
    console.error(`Use Conventional Commit subjects (type(scope): summary):\n${lines.join("\n")}`);
    process.exit(1);
  }
  console.log("commit messages ok");
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
