# 0058. One SFU commits to a busy record one at a time

- Status: Accepted
- Date: 2026-12-25

## Context

The Redis control-plane store ([ADR 0024](0024-one-atomic-control-plane-store.md)) commits optimistically: read, run the command, then write only if nothing it read has changed. Every attendee join of a scheduled webinar adds one to the count on the same webinar record, and all of them reach the SFU that holds the room. When many join at once, each round of attempts lets one commit through and refuses the rest.

A command had 12 attempts with short waits. With 400 real socket clients joining one webinar at once, all 400 got in and the join count said 112 and 115 in two runs. The join handler did not look at the result, so nothing was logged. Reads validate the same way and had the same 12 attempts, so with 500 people arriving within 200 ms, 182 and 558 of 1500 simulated joins in two runs failed outright because the webinar could not be read.

## Decision

In the Redis backend, a command that may write first waits its turn behind the commands of this SFU that start from the same record, unique key or tag (`Turns`, keyed by the first thing the command reads). Only other SFUs, and commands that reach the record by another route, can still cause a conflict.

A command retries until a time limit, 5 s including its wait in line (`CONTENTION_LIMIT_MS`), instead of a number of attempts. A write waits a random time up to 32 ms between attempts, so two SFUs in step fall out of step. A read retries at once and never waits in line, so joining a meeting does not queue behind the count.

A commit that fails with a storage error lets everyone behind it go at once. Each then gets its own storage error within its own request deadline, instead of a line of 2 s timeouts ending in a misleading "changed elsewhere".

Turns only reduce conflicts. The commit script still checks every revision, and the write permits and lost-reply handling of ADR 0024 are untouched, so a mistake in the line can cost attempts but never a write.

The join handler logs a join the store refuses, with the reason and nothing about the person, and does not wait for the answer.

## Consequences

- One SFU counts joins as fast as Redis answers them one after another. More joins than fit in 5 s are refused, and each is logged.
- This relies on a Redis close to the SFU. With Redis on the same host, 500 joins at once are all counted; with 2 ms added each way, a test counted 194 of 500 before the time limit.
- A host who saves a webinar during a burst waits behind the joins already in line, at most 5 s plus the attempt in progress.
- A command holds one turn only and never waits for a second, so turns cannot deadlock.
- Commands that meet on something other than their first read, such as bookings of different hosts on the active meetings tag, still race each other and rely on the retries.
- Memory, JSON and SQLite commit one command at a time already and do not change.
- Revisit if one webinar must count more joins than one SFU can commit in 5 s.

## Alternatives considered

- **More attempts or longer waits alone:** rejected. With the time limit and no turns, 500 joins at once were all counted but took 2.6 s and about 300 Redis commands each, against 0.3 s and 15 with turns.
- **A Redis counter outside the webinar record (`HINCRBY`):** rejected. The count, the peak and `updatedAt` are part of the record on all four backends, in the legacy import and in every answer. A second home for them needs its own delete, import and lost-reply rules.
- **Adding up joins in the SFU's memory and writing them in batches:** rejected for now. It saves Redis commands, but a crash loses counts already accepted, a batch whose outcome is unknown cannot be retried safely, and the store would still refuse other busy commands.
- **Waiting in line only after a first conflict:** rejected. Every join in a burst would still race once, and new arrivals would keep beating those in line.

## Code

- `packages/sfu/server/controlPlane/backends/redis.ts`: `Turns`, `firstNeed`, `CONTENTION_LIMIT_MS`, `retryWaitMs`, `transact`
- `packages/sfu/server/socket/handlers/joinRoom.ts`: `registerJoinRoomHandler`
- `packages/sfu/test/webinar-join-count.test.ts`: `ADR 0058: counting joins of one webinar on Redis`
- `packages/sfu/test/webinar-join-uncounted.test.ts`
