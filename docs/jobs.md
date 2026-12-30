# Jobs

A job has a name, a payload in JSON, and options. `NewJob.of` turns any type with `std.Json` into a
payload:

```blood
@derive(std.Json)
struct Invoice { order: u64, email: str }

fn bill(q: bloodmq.Queue, invoice: Invoice) -> bloodmq.Added needs { bloodmq.Store, std.sys.Clock } fails { bloodmq.Error } {
    q.add(bloodmq.NewJob.of("invoice", invoice))?
}
```

`Queue.new("mail")` only names a queue. It does not contact Redis, and nothing has to be created
first.

## What happens to a job

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/lifecycle-dark.svg">
  <img src="images/lifecycle-light.svg" alt="A job waits, becomes active, and completes, fails or is delayed until its next attempt." width="900">
</picture>

A job can run more than once, for example when a worker loses its connection right after doing the
work. Write handlers so that this does no harm. See [Production](production.md#a-job-can-run-twice).

## Options

| Option | Default | |
|---|---|---|
| `id` | a number | An id of your own. A second job with it is not added. |
| `delay_ms` | 0 | Run no earlier than this from now. |
| `priority` | 0 | From 1 to 2,097,151, and lower runs first. Jobs without a priority run before those. |
| `attempts` | 1 | How many times the job may run in all. |
| `backoff` | `.None` | How long to wait before the next attempt. |
| `lifo` | false | Run before the jobs that are waiting. |
| `dedup` | `.None` | Allow one job at a time for an id. |
| `keep_completed`, `keep_failed` | the worker's | How long to keep the job when it is over. |

## Delay and retries

```blood
fn remind_tomorrow(q: bloodmq.Queue, invoice: Invoice) -> bloodmq.Added needs { bloodmq.Store, std.sys.Clock } fails { bloodmq.Error } {
    q.add(bloodmq.NewJob.of("reminder", invoice).with(bloodmq.JobOptions {
        // One reminder for each order, however often this runs.
        id: "reminder-${invoice.order}"
        delay_ms: 86_400_000
        attempts: 8
        backoff: .Exponential { delay_ms: 30_000, jitter: 0.5 }
    }))?
}
```

A delayed job starts at its time or up to about 0.1 seconds later, because Redis wakes a waiting worker
about ten times a second.

An exponential backoff doubles after each failure, up to 24 hours. `jitter: 0.5` shortens each wait by
a random part of up to a half, so that jobs that failed together do not all come back together.

## Unique jobs

`Queue.add` says what it did:

| `Added` | |
|---|---|
| `Created(id)` | The job is in the queue. |
| `Duplicate(id)` | A job with this `id` exists already. |
| `Deduplicated(id)` | Another job holds this `dedup` id. |

There are two ways to avoid doing the same thing twice:

- **`id`** is free again when the record of the job is gone. Workers keep the last 1,000 completed jobs,
  so on a busy queue an old id comes free after a while.
- **`dedup`** is held until the job is over, or for exactly `ttl_ms` if you set that.

With `replace`, the newest job wins while the older one is delayed:

```blood
/// Many edits in a row lead to one job, which has the latest text.
fn reindex(q: bloodmq.Queue, document: u64, text: str) -> bloodmq.Added needs { bloodmq.Store, std.sys.Clock } fails { bloodmq.Error } {
    q.add(bloodmq.NewJob.of("reindex", text).with(bloodmq.JobOptions {
        delay_ms: 5_000
        dedup: .Some(bloodmq.Dedup { id: "document-$document", replace: true })
    }))?
}
```

## Many jobs at once

```blood
/// All of them, or none.
fn bill_all(q: bloodmq.Queue, invoices: Vec<Invoice>) -> Vec<bloodmq.Added> needs { bloodmq.Store, std.sys.Clock } fails { bloodmq.Error } {
    q.add_all(invoices.map({ i => bloodmq.NewJob.of("invoice", i) }))?
}
```

## Reading and operating a queue

```blood
/// Why the latest failures happened, newest first.
fn failures(q: bloodmq.Queue) -> Vec<str> needs { bloodmq.Store } fails { bloodmq.Error } {
    q.list(.Failed, 0, 20)?.map({ job => "${job.id}: ${job.failed_reason ?? "no reason"}" })
}
```

| | |
|---|---|
| Read | `counts`, `get`, `get_all`, `state`, `list`, `ids`, `due_times` |
| One job | `retry`, `promote` (run a delayed job now), `remove` |
| Many jobs | `retry_all`, `promote_all`, `clean` (old finished jobs), `drain` (waiting jobs) |
| The queue | `pause`, `resume`, `is_paused`, `set_global_concurrency`, `obliterate` |

`bloodmq.queue_names("bull")` finds the queues that exist.

## Limits

A payload can have up to 1 MiB, unless `Queue.with_max_payload` says otherwise. For more than a few
kilobytes, store the data elsewhere and put its key into the job.

An `id` must not contain `:`, and must not be all digits, because the queue makes such ids itself.
