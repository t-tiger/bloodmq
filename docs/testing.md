# Testing

`bloodmq.sim.Memory` stands in for Redis. It keeps the queues in memory and runs the same Lua scripts as
the real store, so a test sees the real behaviour of a queue. With a simulated clock, waiting takes no
time:

```blood
test "a mail that cannot be sent is tried five times (sim)" {
    // One hour passes here, and the test takes milliseconds.
    provide { std.tasks.SimClock, std.sys.Random.Fixed, bloodmq.sim.Memory, std.tasks.Tasks.Deterministic, bloodmq.Zones.UtcOnly, bloodmq.Observer.Silent, Mailer } {
```

| Layer | In place of |
|---|---|
| `bloodmq.sim.Memory` | `bloodmq.redis.Server` |
| `std.tasks.SimClock` | the clock |
| `std.tasks.Tasks.Deterministic` | threads, so that every run is the same |
| `std.sys.Random.Fixed` | random numbers, so that jitter is always the same |
| `bloodmq.Zones.UtcOnly` | the time zones of the operating system |

## Let time pass

This helper runs a worker for a while:

```blood
/// Lets a worker run for `ms` of virtual time.
fn work_for(q: bloodmq.Queue, config: bloodmq.WorkerConfig, ms: u64) needs { bloodmq.Handler, bloodmq.Observer, bloodmq.Store, bloodmq.Zones, std.sys.Clock, std.sys.Random, std.tasks.Tasks } fails { bloodmq.Error } {
    let stop = std.tasks.CancelSource.new()
    let ended = scope {
        let worker = fork { q.work(config, stop)? }
        let _ = try std.tasks.sleep(std.time.millis(ms.to_i64()))
        stop.cancel()
        std.tasks.Task.join(move worker)
    }
    std.tasks.CancelSource.close(move stop)
    ended?
}

/// Nothing gets lost in memory, so the worker need not look around every few seconds.
fn patient() -> bloodmq.WorkerConfig { bloodmq.WorkerConfig { idle_wait_ms: 3_600_000, stalled_check_ms: 3_600_000 } }
```

Use `patient()` when a test crosses minutes or hours. An idle worker otherwise looks at the queue every
five seconds of virtual time, and each look costs real time.

## Replace the outside world

The handler in [Workers](workers.md#outcomes) needs a `Payments` service. A test provides one that gives
the answers that you want to try:

```blood
test "a payment is put off, held back, tried again, and made (sim)" {
    provide { std.tasks.SimClock, std.sys.Random.Fixed, bloodmq.sim.Memory, std.tasks.Tasks.Deterministic, bloodmq.Zones.UtcOnly, bloodmq.Observer.Silent, Answers([200, 500, 429, 409]), Charge } {
        let q = bloodmq.Queue.new("payments")?
        let id = q.add(bloodmq.NewJob.of("charge", invoice()).with(bloodmq.JobOptions { attempts: 2 }))?.id()
        work_for(q, patient(), 120_000)?
        let .Some(job) = q.get(id)? else { fail bloodmq.Error.JobNotFound }
        assert job.result == .Some("{\"paid\":true}")
        // Only the 500 and the 200 used an attempt.
        assert job.attempts_made == 2
        assert job.attempts_started == 4
    }
}
```

[`examples/guide/guide_tests.blood`](../examples/guide/guide_tests.blood) has this and more.

## Good to know

- `Random.Fixed` gives the same bytes each time, so random ids are the same too. Give the jobs of a flow
  ids of their own in a test.
- Test only what was added, without a worker: look at `Queue.counts` and `Queue.list`.
- A worker with a high `concurrency` makes virtual time slower. Use 1 unless the test is about that.
- To test against a real server, provide `bloodmq.redis.Server` with `std.sys.Host`, `tls.Disabled` and
  `std.tasks.PoolTasks`, and give each test a queue with a name of its own.
