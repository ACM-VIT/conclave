# 0052. The deploy fuzz reuses a pass on the same inputs

- Status: Accepted
- Date: 2026-12-25

## Context

The deploy fuzz (`fuzz-a`, `fuzz-b`, `fuzz-c`) is seeded, so the same files give the same cases. In the 30 days before this record CI ran 862 fuzz jobs over 18 versions of those files. They were the slowest jobs in every run and belonged to no required check, so a pull request that broke `deploy-sfu.sh` could merge before its fuzz ended.

Most of each case went to starting programs. The test's fake `docker` was a Node script, started once for every `docker` call the deploy makes.

## Decision

- **A pass is recorded per set of inputs.** `scripts/ci/run.mjs` hashes everything a fuzz job can read, and the workflow uploads a small artifact named after the hash when the job passes. A later job that finds that name passes without running the fuzz and links to the run that did.
- **The job cannot read a file the hash leaves out.** It runs in a folder holding only the files listed in `passOnce` and a `package.json` cut down to the scripts it uses. A new dependency that is missing from the list fails the job.
- **Doubt means run.** No artifact, an expired one, one from another repository, an API error or a runner that does not name its image all run the fuzz.
- **The fuzz is now part of the required `test` check.** `test-result` needs `test-deploy-fuzz` to succeed, so a skipped or cancelled fuzz fails it.
- **The fake `docker` answers inside the test process.** The program the deploy starts is a small shell script that passes the call to the test over a socket.

Only the three fuzz jobs may reuse a pass. `scripts/ci/jobs.test.mjs` and `scripts/ci/pass-once.test.mjs` hold that line.

## Consequences

- A change to a listed file, the Node version, the runner image or the workflow runs the full fuzz again.
- The artifact lasts 30 days, the most this repository allows, then the fuzz runs once more.
- Anyone who can push a branch here can write an artifact with any name. They can also edit the workflow, so this gives them nothing new. Artifacts from forks are refused.
- Jobs that wait on the disk keep their temporary files in `/dev/shm`. A hosted runner sometimes takes seconds to sync a file, and five tests failed on their time limit for that alone.

## Alternatives considered

- **Path filters on the workflow:** they skip on what changed since the base, not on what was tested, and a skipped job reports success.
- **The Actions cache:** a cache saved on one branch cannot be read from another, and entries leave early when the repository is over its limit.
- **Fewer seeds:** the jobs would be quicker and find less.
- **A nightly fuzz:** a broken deploy script would reach `staging` first.

## Code

- `scripts/ci/pass-once.mjs`: `inputsOf`, `markerName`, `earlierPass`
- `scripts/ci/jobs.mjs`: `deployFuzz`
- `scripts/ci/run.mjs`
- `.github/workflows/ci.yml`: `test-deploy-fuzz`, `test-result`
- `scripts/test-support/docker-stand-in.mjs`
- `scripts/ci/pass-once.test.mjs`
