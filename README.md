<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="bloodmq" width="300">
  </picture>
</p>

<p align="center">
  A job queue for <a href="https://github.com/anomalyco/blood">Blood</a> on Redis or Valkey, with a dashboard.<br>
  It shares its queues with BullMQ.
</p>

<p align="center">
  <a href="https://github.com/t-tiger/bloodmq/actions/workflows/ci.yml"><img src="https://github.com/t-tiger/bloodmq/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-23704f" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Blood-0.0.26-b4371f" alt="Blood 0.0.26">
</p>

<p align="center">
  <a href="docs/getting-started.md">Getting started</a> &nbsp; <a href="docs/README.md">Documentation</a> &nbsp; <a href="examples">Examples</a> &nbsp; <a href="CHANGELOG.md">Changelog</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png">
  <img src="docs/images/dashboard-light.png" alt="The dashboard says in words which queues have failed jobs, fall behind or are paused, and lists the counts of each queue.">
</picture>

- **Works with BullMQ v6.** Producers and workers of both can use one queue. bloodmq runs BullMQ's own
  Lua scripts, so the data is the same.
- **Tests without Redis.** The store in memory runs those scripts too, in virtual time. A test of five
  retries over an hour takes milliseconds.
- **A dashboard in your program.** It is a few routes, or a program of its own, and you decide who may
  act.
- **Defaults that end.** Jobs have a time limit, old jobs are cleaned up, and a stop does not wait
  forever.

> [!WARNING]
> Blood is pre-alpha, and so is bloodmq. Read [Production](docs/production.md) before you rely on it.

## Quick start

A handler gets a job, and returns what became of it:

```blood
/// Does the work. It sees the job and decides what became of it.
layer Mailer: bloodmq.Handler {
    fn handle(job: bloodmq.Job) -> bloodmq.Outcome {
        if job.name != "welcome" { return .FailPermanently("nothing here handles this name") }
        let .Ok(w) = try std.json.decode<Welcome>(job.data) else { return .FailPermanently("this is not a Welcome") }
        // A failure is tried again as long as the job has attempts left.
        if w.user_id == 0 { return .Fail("the mail server is busy") }
        .Complete("{\"sent\":true}")
    }
}
```

Any program can add jobs for it:

```blood
fn welcome(q: bloodmq.Queue, user_id: u64) -> bloodmq.Added needs { bloodmq.Store, std.sys.Clock } fails { bloodmq.Error } {
    q.add(bloodmq.NewJob {
        name: "welcome"
        data: std.json.encode(Welcome { user_id })
        // Asking twice for the same user adds one job.
        options: bloodmq.JobOptions { id: "welcome-$user_id", attempts: 5, backoff: .Exponential { delay_ms: 60_000, jitter: 0.5 } }
    })?
}
```

[Getting started](docs/getting-started.md) has the `package.blood` to copy, the worker, and a test.

To see it work first, with workers, made-up jobs and the dashboard:

```sh
git clone https://github.com/t-tiger/bloodmq.git && cd bloodmq
docker compose up -d                 # Valkey on port 6380, or use a server of your own
REDIS_URL=redis://127.0.0.1:6380/0 blood run bloodmq.demo.main
```

Then open <http://127.0.0.1:8790>.

## What there is

| | |
|---|---|
| [Jobs](docs/jobs.md) | delay, priority, retries with backoff and jitter, unique jobs, bulk add |
| [Workers](docs/workers.md) | concurrency, time limit, rate limit, recovery of jobs whose worker died, clean stop, events |
| [Schedules](docs/schedules.md) | fixed interval, or cron with a time zone |
| [Flows](docs/flows.md) | a job that runs after others, over several queues |
| [Dashboard](docs/dashboard.md) | search, retry, pause, flows, hidden fields, light and dark, phone, keyboard |
| [Testing](docs/testing.md) | a store in memory, virtual time |
| [SQL transactions](docs/transactions.md) | add a job only if the transaction commits, on PostgreSQL and SQLite |

Do you know [BullMQ](docs/from-bullmq.md) or [Sidekiq](docs/from-sidekiq.md)? Those pages say what each
feature is called here, and what is missing.

## How it fits together

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-dark.svg">
  <img src="docs/images/architecture-light.svg" alt="Programs add jobs to Redis, and workers in Blood or BullMQ run them. The dashboard reads the same keys." width="900">
</picture>

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to run the tests.
Behaviour starts in the [specification](docs/spec/README.md), where each requirement has a number and a
test.

## License

[MIT](LICENSE). The Lua scripts come from BullMQ, which is MIT licensed too: see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). bloodmq is not affiliated with BullMQ or Sidekiq.
