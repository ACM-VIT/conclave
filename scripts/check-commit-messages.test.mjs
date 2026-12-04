import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { badSubjects, commitRange } from "./check-commit-messages.mjs";

const CHECK = fileURLToPath(new URL("./check-commit-messages.mjs", import.meta.url));

test("conventional subjects with optional slash scope, paren scope and bang pass", () => {
  assert.deepEqual(
    badSubjects([
      "feat: add polls",
      "fix(native): keep the mic muted",
      "feat/webinar: promote attendees",
      "chore(deps)!: drop node 20",
      "revert: undo the cache change",
    ]),
    [],
  );
});

test("plain sentences, missing space and unknown types fail", () => {
  assert.deepEqual(badSubjects(["Add polls", "fix:no space", "wip: halfway", "Feat: caps"]), [
    "Add polls",
    "fix:no space",
    "wip: halfway",
    "Feat: caps",
  ]);
});

test("pull requests compare against their base branch; other events skip", () => {
  assert.deepEqual(commitRange([], { GITHUB_EVENT_NAME: "pull_request", GITHUB_BASE_REF: "staging" }), { base: "origin/staging", head: "HEAD" });
  assert.equal(commitRange([], { GITHUB_EVENT_NAME: "push", GITHUB_BASE_REF: "" }), null);
  assert.equal(commitRange([], { GITHUB_EVENT_NAME: "merge_group" }), null);
  assert.deepEqual(commitRange(["abc", "def"], {}), { base: "abc", head: "def" });
});

test("an empty subject fails and every failure names its commit", (t) => {
  const repo = mkdtempSync(path.join(tmpdir(), "commit-messages-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=check", "-c", "user.email=check@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "base");
  git("commit", "-q", "--allow-empty", "-m", "chore: start");
  const base = git("rev-parse", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "feat: add polls");
  git("commit", "-q", "--allow-empty", "--allow-empty-message", "-m", "");
  const empty = git("rev-parse", "--short=12", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "Add polls");
  const plain = git("rev-parse", "--short=12", "HEAD");

  const result = spawnSync(process.execPath, [CHECK, base, "HEAD"], { cwd: repo, encoding: "utf8" });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, new RegExp(`${empty} \\(empty subject\\)`));
  assert.match(result.stderr, new RegExp(`${plain} Add polls`));
  assert.doesNotMatch(result.stderr, /feat: add polls/);
});
