import assert from "node:assert/strict";
import { test } from "node:test";
import { badSubjects, commitRange } from "./check-commit-messages.mjs";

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
