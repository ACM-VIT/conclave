# 0054. A deploy removes the SFU images nothing can return to

- Status: Accepted
- Date: 2026-12-25

## Context

Every deploy tags its build `<project>-sfu:<commit>` and `<project>-sfu:<commit>-candidate`, and nothing took those tags off. Each release stayed on the host for good, although `--rollback` only ever goes back one release. The production disk is 61 GB and mostly full ([ADR 0043](0043-journald-deletes-server-logs-after-30-days.md)), and a full disk stops the next build, the recordings and SQLite.

`docker image prune` cannot do this. Without `-a` it skips tagged images, and with `-a` it also takes images of other projects on the host that no container happens to use.

## Decision

After a forward deploy that selects every instance and verifies each one is serving, `deploy-sfu.sh` calls `scripts/sfu-images.mjs`, which removes the tags that script gave to builds nothing refers to any more.

- Only the names the deploy gives a build are candidates: a commit hash, with or without `-candidate`, in `<project>-sfu` and `<project>-sfu-canary`.
- An image stays when a container uses it, running or stopped, when the release record or a deploy journal names it, or when it has any other tag, such as `last-good`, `previous-good`, `rollback-<service>` or one added by hand. Cleanup also keeps images referenced by digest. Cleanup inspects each candidate for digest references. Docker's classic store reports them in `RepoDigests`. Its containerd store includes them in `RepoTags` and also computes a `RepoDigests` entry for ordinary local tags.
- Nothing goes when an instance's journal is not idle, a rollback is unfinished, or anything cannot be read.
- Cleanup removes tags by name without force or pruning untagged parent images.
- Cleanup is the last step and has time limits. It checks that its inherited file descriptor matches the deploy lock file and takes the same kernel lock through that descriptor before reading Docker. Cleanup errors leave the deploy successful.

## Consequences

- The host keeps the current release and the one before it. The first full deploy can remove all eligible older tags in one run.
- Deploying an older commit than those two builds it again.
- Taking a tag off frees no disk by itself. Docker keeps the layers as build cache until its own garbage collection or a prune takes them; while a tag holds them, neither can. On Docker 28.5 two old releases kept their 1.75 GB until `docker builder prune`. That command affects every project on the host, so an operator runs it (`docs/ops/sfu-deploys.md`).
- An image without a tag, such as the one left by rebuilding an edited checkout, stays, because nothing shows who built it.

## Alternatives considered

- **`docker image prune -a --filter until=...`:** takes other projects' images, and age says nothing about whether a rollback needs an image.
- **A label on the image and a prune by label:** images built before the label would stay, and the filter still knows nothing of the release record or the journals.
- **A timer on the host:** runs beside deploys, needs its own lock and installation, and frees nothing a deploy could not.
- **Keep the last N releases:** N is a guess. The release record already says which images a rollback can use.

## Code

- `scripts/sfu-images.mjs`: `planRemoval`, `readRecord`, `readJournal`
- `scripts/deploy-sfu.sh`: the last step
- `scripts/sfu-images.test.mjs`: `test:sfu-images`, in the `test-backup` CI job
