# Changelog

This follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org). Until 1.0, a minor version can change the API.

## Unreleased

- Workers stop polling from non-listening idle slots, avoid an extra fetch when a finished job empties
  the queue, coordinate rate-limit waits through a single slot, precompute per-slot keys/options, and
  cache loaded time zones and parsed cron schedules.
- Dashboard endpoints batch Redis calls (overview, job detail, schedules, bulk actions, and
  level-by-level flow traversal), fetch list/search rows with `HMGET` instead of `HGETALL`, cache
  overview and queue-discovery results briefly, serve pre-gzipped static assets with `ETag`/`304`, and
  abort superseded browser fetches while slowing background polling on searches and finished jobs.
- Redis batches eliminate `SCRIPT EXISTS` round trips by caching loaded script SHAs for non-atomic
  batches and using first-`EVAL`/subsequent-`EVALSHA` inside atomic `MULTI`/`EXEC` batches; idle pool
  probes discard older dead connections together.
- Outbox relays group interleaved queues per batch, check for queued rows before opening a write
  transaction, and use interruptible sleeps.
- `bloodmq.sim.Memory` avoids cloning collections on reads and writes, indexes sorted sets by member,
  and initializes its Lua prelude once per VM.
- CI caches `~/.cache/blood/objs`, shares a lockfile-keyed package cache across jobs, and CoW-seeds
  compiler databases in `tools/test.mjs` and `tools/mutate.mjs`.

## 0.2.0 (2026-12-31)

- **Breaking:** bloodmq needs Blood 0.0.28.
- **Breaking:** `bloodmq.redis.Server` needs a `tls.Tls`, so a program chooses its TLS. Add `tls` to the
  `deps`, and `tls.Unaudited` before the server in `provide`. That is what `rediss://` used until now.
  `tls.Disabled` is enough for `redis://`. The grants have changed too: see
  [Getting started](docs/getting-started.md#1-install).
- Tests on `bloodmq.sim.Memory` run several times faster. It compiles the Lua scripts when the test is
  built, and keeps one Lua state between calls.

## 0.1.0 (2026-12-30)

The first version.

- Queues in Redis or Valkey, in the format of BullMQ v6
- Jobs with delay, priority, retries, backoff, custom ids, deduplication and bulk add
- Workers with up to 64 jobs at once, time limits, rate limits, recovery of stalled jobs and a clean stop
- Schedules with a fixed interval, or cron with time zones
- Flows over several queues
- A dashboard, inside a program or on its own
- A store in memory with virtual time, for tests
- An outbox for PostgreSQL and SQLite
