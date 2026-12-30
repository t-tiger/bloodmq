# Production

> [!WARNING]
> Blood is pre-alpha, and so is bloodmq. It has not been load-tested. Blood's TLS has had no audit, so
> do not rely on `rediss://` to protect data in transit.

## Checklist

- [ ] Redis has `maxmemory-policy noeviction`.
- [ ] Redis has AOF persistence turned on.
- [ ] Handlers do no harm when they run twice.
- [ ] Jobs that call other services have `attempts` and a `backoff` with `jitter`.
- [ ] The program stops on SIGTERM, and gets more time than `grace_ms` before it is killed.
- [ ] Something tells you about `Failed` and `StoreFailed` events.
- [ ] The dashboard knows who may act.
- [ ] No personal data is in the reasons that handlers give for failures.

## Redis

`maxmemory-policy` must be `noeviction`. With any other policy Redis may delete jobs when memory runs
out, so bloodmq refuses to work on such a server. If you cannot change the setting, for example on a
managed server that hides it, set `require_noeviction: false` in `bloodmq.redis.Config`.

Without AOF, a restart of Redis loses the latest jobs.

bloodmq talks to one server. Redis Cluster and Sentinel are not supported.

| `bloodmq.redis.Config` | Default | |
|---|---|---|
| `url` | | `redis://user:password@host:port/db` |
| `max_connections` | 16 | For ordinary calls. Each idle worker holds one more. |
| `acquire_timeout_ms` | 5 seconds | Longest wait for a free connection. |
| `call_timeout_ms` | 10 seconds | Longest wait for an answer. |

Two programs can share a server if they use different prefixes: `Queue.with_prefix("shop", "mail")`.

## A job can run twice

Delivery is at least once. A worker can do the work and then lose Redis, or its power, before it has
recorded that. The job then runs again.

Make the second run harmless. Give `job.id` to the service that you call as its idempotency key, or
write the job's id into your database in the same transaction as its effect.

## How many workers

One worker runs up to 64 jobs at once. Jobs that wait for a network can use most of that. Jobs that
compute are limited by the processor's cores.

Every worker on a queue takes jobs from it, so you can start more programs at any time.

## Errors

`bloodmq.Error` says why an operation did not happen:

| Error | What it means |
|---|---|
| `Store(Unavailable)`, `Store(Timeout)` | Redis did not answer. The call may have run. Add a job with an `id`, and it is safe to try again. |
| `Store(Server)` | Redis refused the call. The text says why. |
| `Invalid` | The input is not allowed. The text says what to change. |
| `JobNotFound` | The job was removed, or cleaned up when it was over. |
| `WrongState` | For example, retrying a job that has not failed. |
| `LockLost` | A worker is running the job. |
| `BelongsToScheduler` | Remove the schedule, and its job goes too. |

A running worker survives a Redis failure. It reports `StoreFailed` and tries again.

## Troubleshooting

**The worker stops at once with `maxmemory-policy is …`.** See [Redis](#redis).

**Jobs wait, and nothing runs them.** Is the queue paused? Do the program and the worker use the same
server, database number, prefix and queue name?

**A job reports `Stalled`.** Its worker died, or could not reach Redis for `lock_ms`. The job runs again,
and fails when this has happened more than `max_stalled` times.

**`rejected service_wiring … was not granted`.** `package.blood` does not approve everything that a
package needs. Compare it with [Getting started](getting-started.md#1-install).
