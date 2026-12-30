# bloodmq documentation

New here? Start with [Getting started](getting-started.md). It takes you from an empty folder to a
running worker, a test and a dashboard.

## Guides

| | |
|---|---|
| [Getting started](getting-started.md) | Install, add a job, run a worker |
| [Jobs](jobs.md) | Delay, priority, retries, unique jobs, bulk add, what happens to a job |
| [Workers](workers.md) | Outcomes, time limits, rate limits, clean stop, events |
| [Schedules](schedules.md) | Fixed intervals, and cron with time zones |
| [Flows](flows.md) | A job that runs after other jobs |
| [Dashboard](dashboard.md) | In your program or on its own, access, hidden fields |
| [Testing](testing.md) | Tests without Redis, where hours pass in milliseconds |
| [SQL transactions](transactions.md) | Add a job only if the transaction commits |
| [Production](production.md) | Redis settings, deploys, errors, a checklist |

## Coming from another library

- [BullMQ](from-bullmq.md): what each feature is called here, and how to share a queue
- [Sidekiq](from-sidekiq.md): what each feature is called here

## Reference

- `blood map 'bloodmq.*' --docs` lists every public name with its documentation.
- The [specification](spec/README.md) holds the design, the numbered requirements, and how each is
  tested.
- [`examples/`](../examples) has complete programs. Every Blood example in these pages is part of one
  of them, so it compiles and is tested.
