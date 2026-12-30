# Changelog

This follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org). Until 1.0, a minor version can change the API.

## Unreleased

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
