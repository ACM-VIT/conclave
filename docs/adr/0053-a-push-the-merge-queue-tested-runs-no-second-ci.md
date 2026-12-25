# 0053. A push the merge queue tested runs no second CI

- Status: Accepted
- Date: 2026-12-25

## Context

The merge queue runs CI on a commit and then moves the branch to that same commit. The push that follows used to run all of CI again. In December 2026 that was 20 of 23 pushes and 1,098 of 6,940 machine minutes, on an account that runs 20 jobs at once while one CI run needs 16.

Three things make a plain skip unsafe:

- GitHub counts a skipped job as a passing check, and checks belong to the commit. A staging to main pull request has the same head commit as the last push to staging, so a skipped `test` on that push could satisfy the pull request's required `test`.
- Repository admins can merge without the queue, and then nothing has tested the commit.
- Pull requests can only restore caches saved on their base branch or the default branch, so something must still run on the push to save them.

## Decision

The CI workflow has no `push` trigger. A separate workflow, After push, saves the caches, and starts CI with `workflow_dispatch` unless the merge queue tested exactly that commit for that branch with every required check green.

- Every doubt runs CI: a forced push, no previous commit, no queue run, a required check that is missing or not green, or any failure to read the result.
- If CI cannot be started, the `queue-result` job fails.
- The comment ratchet compares a queued commit with `merge_group.base_sha`, and a dispatched run with the commit the branch was on before the push. That is the exact comparison the push run made.

## Consequences

- A push after the queue costs two small jobs. An admin merge still gets the whole of CI.
- Optional jobs, such as the deploy crash run, may still be running or may have failed in the queue run. Their result shows there and is not repeated.
- `queue-result` holds `actions: write`, which starting a workflow needs. It runs only on pushes to staging and main.
- A dispatched run tests the branch's newest commit, which can be later than the push that started it. The ratchet then covers the whole range.
- `REQUIRED_CHECKS` must match the branch ruleset. A check added to the ruleset must be added there too.

## Alternatives considered

- **A job-level `if` on the CI jobs:** leaves skipped checks on the commit, which GitHub counts as passes.
- **Cancelling the push run when the queue already passed:** leaves cancelled required checks on the commit that the next staging to main pull request uses.
- **No push workflow at all:** admin merges would go untested and pull requests would lose their caches.

## Code

- `.github/workflows/after-push.yml`: `queue-result`, `save-caches`
- `.github/workflows/ci.yml`
- `scripts/ci/after-push.mjs`: `reasonForFullRun`, `startFullRun`, `REQUIRED_CHECKS`
- `scripts/ci/after-push.test.mjs`
