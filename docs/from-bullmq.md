# Coming from BullMQ

bloodmq runs BullMQ's own Lua scripts and keeps jobs in the same format, so both can work on the same
queue. The tests run bloodmq against BullMQ 6.9.3 in both directions.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/architecture-dark.svg">
  <img src="images/architecture-light.svg" alt="Programs add jobs to Redis, and workers in Blood or BullMQ run them. The dashboard reads the same keys." width="900">
</picture>

## Share a queue

Use the same Redis, the same prefix (`bull` unless you changed it) and the same queue name:

```js
await new Queue('mail', { connection }).add('welcome', { user_id: 7 });
```

A bloodmq worker on `Queue.new("mail")` runs this job, and the other way round.

> [!IMPORTANT]
> This is for BullMQ v6. Sharing a queue with v5 has not been tested. Every worker of a queue can get
> every job, so all of them must know all the names.

## What it is called here

| BullMQ | bloodmq |
|---|---|
| `queue.add(name, data, opts)` | `q.add(NewJob.of(name, data).with(options))` |
| `queue.addBulk` | `q.add_all` |
| `opts.jobId` | `options.id`. The answer says when the id existed. |
| `opts.deduplication` | `options.dedup` |
| `opts.removeOnComplete`, `removeOnFail` | `keep_completed`, `keep_failed` |
| `new Worker(name, fn, { concurrency })` | `q.work(WorkerConfig { concurrency }, stop)` |
| return a value | `.Complete(json)` |
| `throw new Error(…)` | `.Fail(reason)` |
| `throw new UnrecoverableError(…)` | `.FailPermanently(reason)` |
| `moveToDelayed` and `throw new DelayedError()` | `.Delay(ms)` |
| `worker.rateLimit(ms)` and `throw Worker.RateLimitError()` | `.RateLimit(ms)` |
| `worker.on('failed', …)`, `QueueEvents` | an `Observer`, for the events of its own worker |
| `queue.upsertJobScheduler` | `q.upsert_schedule` |
| `FlowProducer.add` | `add_flow` |
| `failParentOnFailure` and its relatives | `on_failure`, which is required |
| `worker.close()` | `stop.cancel()` |
| bull-board | `bloodmq.ui` |

## Defaults that differ

| | BullMQ | bloodmq |
|---|---|---|
| Finished jobs | kept forever | the last 1,000 completed and 5,000 failed |
| Time limit | none | 30 minutes |
| Stop | waits without a limit | waits 25 seconds, then cancels, and gives the job back |
| Exponential backoff | grows without a limit | up to 24 hours |
| A child that fails | the parent waits | you have to choose |

These apply to jobs that bloodmq adds and to workers of bloodmq.

## Not here

Job progress and logs, sandboxed processors, groups, adding children from a running job, and Redis
Cluster. A job with progress from a BullMQ worker is shown as it is.
