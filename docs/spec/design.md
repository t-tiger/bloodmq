# Design

## Goals

- Cover the features teams rely on in BullMQ and Sidekiq, with safer defaults.
- Interoperate with BullMQ v6 on the same queues, in both directions.
- Let users test job code without Redis and without waiting for real time.
- Ship a dashboard that is good enough to replace a separate one.

## Non-goals for the first version

PostgreSQL as the queue's storage, Redis Cluster and Sentinel, sandboxed
processors, per-group fairness, batches, encryption, job logs and progress, and
migration of BullMQ v5 data.

## Packages

| Package | Purpose | Depends on |
|---|---|---|
| `bloodmq` | Queue, worker, flows, schedulers, codecs, `Store` service | `msgpack`, `schedule`, `time` |
| `bloodmq.redis` | `Store` on a real Redis or Valkey, with a connection pool | `redis`, `pool` |
| `bloodmq.sim` | `Store` in memory, running the same Lua scripts | `lua`, `msgpack` |
| `bloodmq.ui` | Dashboard and JSON API as an `http.App` | `http` |
| `bloodmq.outbox` | Enqueue inside a SQL transaction | `sql` |

An application takes only the packages it uses. `bloodmq.sim` asks for the
clock, files (time zones), random numbers and threads, and never for the network.

## Decisions

### D1. State changes run BullMQ's own Lua scripts

The scripts are vendored from the published `bullmq` npm package, unmodified,
with their version recorded. They are the wire contract. Reimplementing them
would create a second, subtly different contract.

Where bloodmq needs to know more than a script returns, it wraps the script in
a function inside the same atomic call. It never edits the script.

### D2. `Store` is a small service

`Store` runs a script, runs a plain command, and waits for a queue marker.
Everything else is above it. A layer for real Redis and a layer for memory are
therefore small enough to compare exhaustively.

### D3. The in-memory store runs the same scripts

`bloodmq.sim` implements the Redis commands that the scripts call and runs the
scripts in Blood's Lua interpreter. It is not a second queue implementation, so
a test on it exercises the production state machine. The conformance suite runs
on both stores and compares them.

### D4. Handlers return an outcome

A handler returns an `Outcome`: complete, fail, fail without retry, delay, or
rate limit. BullMQ signals the last three with special exceptions. An outcome
makes every case visible in the type.

Adding children from a running job, and then waiting for them, is not supported.
A flow is added whole.

### D5. Safer defaults than BullMQ

| Topic | BullMQ | bloodmq |
|---|---|---|
| Finished jobs | Kept forever | Keep 1,000 completed and 5,000 failed |
| Job timeout | None | 30 minutes; `Never` must be written |
| Graceful stop | No limit | 25 seconds, then cancel, then release |
| Exponential backoff | No cap | Capped at 24 hours |
| Child failure in a flow | Parent waits forever | The policy is a required field |
| Lost lock | Event only | The job is cancelled |
| Duplicate add | Looks like success | Typed result with the existing id |

These are bloodmq producer and worker defaults. They do not change jobs that
BullMQ producers add.

### D6. A dashboard needs an access decision

The dashboard has no default for access. The program passes a policy that maps a
request to `None`, `Read` or `Write`. The API enforces it, and the page hides
actions the caller cannot use.

### D7. Payloads are private by default in shared output

Logs and errors never contain job data. The dashboard redacts configured field
names on the server, before a response is built.

### D8. The outbox fixes the id before the commit

`bloodmq.outbox` writes a job into a table in the caller's transaction, with the
id that the job will have. A relay adds the job and then deletes the row. If it
stops between the two, the next relay adds the same id again, and the queue
answers `Duplicate`. This works as long as the queue keeps the job's record, so
`record` refuses `Keep.None`.

### D9. The dashboard is plain files

The page, script and style are three files without a build step or a package from
npm. They are compiled into the program. The content security policy allows only
those files, so text from a job cannot run even if escaping failed.

### D10. Time zones come from the program

`Zones` is a service. `Zones.System` reads the zones of the operating system, and
`Zones.UtcOnly` needs no files.

## Delivery guarantee

At least once. A job can run more than once after a crash, a lost lock or a
network failure while finishing. Handlers must be idempotent. `job.id` with
`job.attempt` identifies a run.

Redis must use `maxmemory-policy noeviction` and should use AOF persistence. The
Redis store refuses to start on another eviction policy unless told otherwise.

## Known limits

- Blood is pre-alpha. Its TLS and cryptography are unaudited, so `rediss://` is
  not suitable for production.
- Cancellation is cooperative. A handler that never checks its token and never
  does cancellable I/O keeps its slot until it returns.
- One worker runs at most 64 jobs at once, because Blood's parallel loop runs no
  more than that. `Queue.work` refuses a higher `concurrency`, so that no one
  gets less than they asked for without knowing.
- The dashboard redacts by field name. The reason that a handler gives for a
  failure has no field names, so it is shown as it is.
- Virtual time costs real time when a worker is idle, because it still looks at
  the queue every `idle_wait_ms`. Raise that and `stalled_check_ms` in tests that
  cross hours.
- Cron supports five or six fields. `L`, `W` and `#` are rejected when a
  schedule is created. A worker that meets one written by BullMQ reports it.

## Licensing

- bloodmq is MIT licensed.
- The Lua scripts are from BullMQ (MIT, Copyright (c) 2018 BullForce Labs AB and
  contributors). `THIRD_PARTY_NOTICES.md` carries the notice, and so does each
  generated file.
- Sidekiq is LGPL-3.0, and its Pro and Enterprise editions are commercial. No
  Sidekiq code, text or asset may be copied. Only publicly documented behaviour
  informed this spec. Do not consult the source of a commercial edition.
- BullMQ is named only to state compatibility. bloodmq is not affiliated with or
  endorsed by BullMQ, and must not use its logo.
- npm packages are used only by the tests and are never shipped.
