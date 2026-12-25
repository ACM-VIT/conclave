# 0055. pnpm check waits for a slot held by a process

- Status: Accepted
- Date: 2026-12-25

## Context

Several agents and people run the full gate on one machine. On 2026-12-23 up to seven ran at once on 18 cores. One or two gates at a time took about 1,000 seconds each. With five, one of twelve finished, after about 3,600. A gate uses four to five cores on average.

A lock that its holder must release gets stuck when the holder is killed, and a lock that expires by age breaks on a slow gate or a machine that slept.

## Decision

`precheck` runs `scripts/slots.mjs check`, which queues in a folder in the user's cache and returns once it is among the first tickets. The ticket belongs to the `pnpm check` process, not to the script: it counts while that process id exists with the same start time. Nothing releases it and nothing expires.

The number of slots is one per 6 cores and 8 GB of memory, at least one, and one fewer while the `build` slot is held. CI takes no slot.

Any failure in the queue lets the check run. `slots.mjs run`, which other tools use as an exclusive lock, stops instead.

## Consequences

- A crash, `kill -9`, a reused process id and a sleeping machine all free or keep the slot correctly without cleanup.
- A gate that hangs but stays alive keeps its slot. The waiting message names its process and `CONCLAVE_CHECK_SLOTS=off` starts without waiting.
- The next check notices a finished one within two seconds, because a process that ends changes no file.
- A stopped process (`Ctrl-Z`) does not count while it is stopped.

## Alternatives considered

- **Wrap the steps in a script that holds the lock:** `scripts/ci/jobs.mjs` reads the step list from `check` to prove CI runs all of it, and a wrapper would hide the steps.
- **`flock`:** macOS ships no such command and Node has no binding for it.
- **One gate at a time:** replaying that day's starts, the queue never emptied, and two gates take no longer than one.

## Code

- `scripts/slots.mjs`
- `scripts/ci/slots.test.mjs`
