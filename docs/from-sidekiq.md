# Coming from Sidekiq

bloodmq does not read Sidekiq's data, so move one job type at a time: change the code that adds the job,
and let Sidekiq finish what it has.

## What it is called here

| Sidekiq | bloodmq |
|---|---|
| `class MailJob` with `perform` | a `Handler`, which gets every job of its queue and looks at `job.name` |
| `MailJob.perform_async(7)` | `q.add(NewJob.of("mail", 7u64))` |
| `perform_in(5.minutes, …)` | `delay_ms: 300_000` |
| `perform_bulk` | `q.add_all` |
| `sidekiq_options retry: 5` | `attempts: 6`, which counts the first run too |
| `sidekiq_retry_in` | `backoff` |
| the Dead set | the failed jobs of each queue |
| `concurrency: 10` | `WorkerConfig { concurrency: 10 }` for each queue |
| queue weights | a worker for each queue, or `priority` within one |
| `-t 25` | `grace_ms: 25_000` |
| Periodic jobs (Enterprise) | [schedules](schedules.md) |
| Unique jobs (Enterprise) | [`id` or `dedup`](jobs.md#unique-jobs) |
| Rate limiting (Enterprise) | `limiter`, or `.RateLimit(ms)` |
| Batches (Pro) | [flows](flows.md), which cover a job that runs after others |
| `Sidekiq::Testing.fake!` | [`bloodmq.sim.Memory`](testing.md) |
| `Sidekiq::Web` | [the dashboard](dashboard.md) |

## What to watch for

- **A job runs once unless you say otherwise.** Sidekiq retries 25 times by default. Set `attempts`.
- **A worker works on one queue.** Run several workers in one program, each in a `fork` of its own.
- **A job has a time limit** of 30 minutes. `timeout` in `WorkerConfig` changes it.
- **The payload is one value,** not a list of arguments. Use a struct with `@derive(std.Json)`.
