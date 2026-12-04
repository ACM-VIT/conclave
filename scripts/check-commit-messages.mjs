import { execFileSync } from "node:child_process";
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
  const out = execFileSync("git", ["log", "-z", "--no-merges", "--format=%h%x00%s", "--abbrev=12", `${base}..${head}`], { encoding: "utf8" });
  const bad = parseCommits(out).filter(({ subject }) => badSubjects([subject]).length > 0);
  if (bad.length > 0) {
    const lines = bad.map(({ hash, subject }) => `  ${hash} ${subject || "(empty subject)"}`);
    console.error(`Use Conventional Commit subjects (type(scope): summary):\n${lines.join("\n")}`);
    process.exit(1);
  }
  console.log("commit messages ok");
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
