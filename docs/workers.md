# Workers

`Queue.work` runs jobs until you tell it to stop. The [quickstart](../examples/quickstart/main.blood)
shows a whole program.

## Outcomes

A handler returns one of these. There are no special exceptions to learn.

| `Outcome` | The job | Uses an attempt |
|---|---|---|
| `Complete(json)` | is done, with a result. `Outcome.done()` has none, and `Outcome.of(value)` encodes one. | yes |
| `Fail(reason)` | runs again if it has attempts left, after its backoff. | yes |
| `FailPermanently(reason)` | failed, whatever attempts are left. | yes |
| `Delay(ms)` | runs again after this time. | no |
| `RateLimit(ms)` | runs again, and no job of the queue starts until then. | no |

```blood
/// What the handler needs from the outside. A test provides its own.
shareable service Payments {
    /// Charges an order, and answers with an HTTP status.
    fn charge(order: u64) -> u16
}

layer Charge: bloodmq.Handler needs { Payments } {
    fn handle(job: bloodmq.Job) -> bloodmq.Outcome {
        let .Ok(invoice) = try job.payload<Invoice>() else { return .FailPermanently("this is not an invoice") }
        match Payments.charge(invoice.order) {
            200 => .Complete("{\"paid\":true}")
            // The order is not ready. That is no failure, so it uses no attempt.
            409 => .Delay(60_000)
            // Nobody may call for a while, so the whole queue rests for 30 seconds.
            429 => .RateLimit(30_000)
            402 => .FailPermanently("the card was declined")
            status => .Fail("the payment service answered $status")
        }
    }
}
```

## Settings

```blood
fn payment_worker() -> bloodmq.WorkerConfig {
    bloodmq.WorkerConfig {
        name: "payments-1"
        concurrency: 20
        timeout: .After(120_000)
        // At most 100 jobs a minute, over all workers of the queue.
        limiter: .Some(bloodmq.Limiter { max: 100, duration_ms: 60_000 })
        keep_completed: .Recent { age_s: 86_400, count: 10_000 }
    }
}
```

| Setting | Default | |
|---|---|---|
| `name` | `bloodmq` | Shown on each job that this worker starts. |
| `concurrency` | 1 | Jobs at once in this worker, from 1 to 64. |
| `timeout` | 30 minutes | How long one attempt may run. `.Never` turns it off. |
| `limiter` | none | Most jobs that start in a period, over all workers. Give every worker of the queue the same one. |
| `keep_completed` | last 1,000 | For jobs that do not say it themselves. |
| `keep_failed` | last 5,000 | For jobs that do not say it themselves. |
| `grace_ms` | 25 seconds | How long running jobs may go on after a stop. |
| `lock_ms` | 30 seconds | How long a job stays with a worker that has died. |
| `stalled_check_ms` | 30 seconds | How often to look for such jobs. |
| `max_stalled` | 1 | How often a job may lose its worker before it fails. |
| `idle_wait_ms` | 5 seconds | Longest wait before an idle worker looks again. New jobs wake it at once. |

`Queue.set_global_concurrency` limits how many jobs run at once over all workers of the queue.

## Being stopped

A handler is cancelled when its job runs out of time, when the worker has lost the job, and when a stop
has waited for `grace_ms`. Sleeps and network calls then fail by themselves. A long computation has to
look:

```blood
/// Computes for a long time without waiting for anything, so it has to look whether it should stop.
layer Count: bloodmq.Handler {
    fn handle(job: bloodmq.Job) -> bloodmq.Outcome {
        let .Ok(limit) = try job.payload<u64>() else { return .FailPermanently("this is not a number") }
        let total: u64 = 0
        for n in 0..limit {
            if n % 10_000 == 0 && std.tasks.scope_cancelled() { return .Fail("stopped halfway") }
            total += n % 7
        }
        bloodmq.Outcome.of(total)
    }
}
```

## Stopping cleanly

Cancel the `stop` that you gave to `Queue.work`, for example on SIGTERM. The worker takes no new jobs,
waits up to `grace_ms` for the running ones, and then cancels them. A job that was cancelled by a stop
goes back to the queue and has not used an attempt.

Give the program longer than `grace_ms` before it is killed. Kubernetes waits for 30 seconds, and the
default of 25 seconds fits into that.

## Events

An `Observer` hears what happens: `Started`, `Completed`, `Retrying`, `Failed`, `Returned`, `Stalled`,
`LockLost` and `StoreFailed`. `Observer.Log` writes them to `std.Log`, and `Observer.Silent` drops them.
Write your own for alerts and metrics:

```blood
/// Says when a job has failed for good.
layer Alert: bloodmq.Observer needs { std.sys.Stdio } {
    fn observe(event: bloodmq.Event) {
        if event is .Failed { queue, name, reason, .. } { std.sys.Stdio.eprintln("$name in $queue gave up: $reason") }
    }
}
```

Events never contain a payload. A `reason` is the text of your handler, so keep personal data out of it.
