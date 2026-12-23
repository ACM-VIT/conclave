# 0043. journald deletes server logs after 30 days

- Status: Accepted
- Date: 2026-12-23

## Context

The privacy policy says server logs, which can include names and email addresses, are kept 30 days. Docker's default `json-file` driver limits logs by size only, so a container kept every line until a deploy replaced it, however long that took, and the deploy then threw all of them away.

## Decision

Every service in the compose files logs to journald, and `scripts/logs/journald-conclave.conf` makes journald delete entries after 30 days.

- journald deletes whole files, by the age of a file's first entry. `MaxFileSec=1day` starts a new file each day, so a line lives 29 to 30 days. With the default of one month, a file's newest lines would go with its oldest.
- `SystemMaxUse=1G` and `SystemKeepFree=1G` fit the production disk, which is 61 GB and mostly full. In production the SFU logs only warnings and errors by default, so 30 days fit well inside 1 GB. If they ever do not, the oldest lines go early.
- Ubuntu forwards the journal to rsyslog, whose `/var/log/syslog` is kept about five weeks. Containers therefore carry the tag `conclave/<name>`, and `scripts/logs/rsyslog-conclave.conf` drops that program name.

## Consequences

- `docker logs` and `docker compose logs` still work, and lines from before a deploy stay readable by container name.
- The limit covers the whole journal, so the host's own entries go after 30 days too.
- A host must have journald and both files installed before a deploy. Without journald Docker refuses to start the container; without the files nothing deletes the logs on time.
- All containers share `docker.service`'s rate limit in journald (10,000 lines in 30 seconds, more with free journal space). We keep the default: a runaway loop loses lines, which journald records, instead of pushing out 30 days of logs.
- Shared-browser session containers set `AutoRemove`, and one-off `--rm` containers go when they finish, so their logs go with them and need no driver of their own.

## Alternatives considered

- **`json-file` with `max-size`:** limits size, not age.
- **A timer that rotates Docker's log files:** Docker does not support other programs changing them, and `docker logs` can break.
- **`log-driver` in `/etc/docker/daemon.json`:** needs a Docker restart, which ends live calls, and hides the choice from the repo.
- **`ForwardToSyslog=no`:** also stops `/var/log/auth.log` and the rest of the host's syslog.

## Code

- `docker-compose.sfu.yml`, `docker-compose.sfu-staging.yml`, `docker-compose.browser.yml`: `logging`, `CONTAINER_LOG_DRIVER`
- `scripts/logs/journald-conclave.conf`
- `scripts/logs/rsyslog-conclave.conf`
- `scripts/deploy-sfu-preflight.test.mjs`: `test("ADR 0043: ...")`
