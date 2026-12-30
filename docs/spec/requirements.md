# Requirements

"Peer" means the reference BullMQ implementation, version 6.9.3. Defaults are
part of the requirement. Times are in milliseconds unless stated.

## ADD: adding jobs

| ID | Requirement | Status |
|---|---|---|
| ADD-01 | A job has a queue, a name and a JSON payload. A peer worker reads the same name, payload and options. | done |
| ADD-02 | Adding returns `Created(id)`, `Duplicate(id)` when the custom id exists, or `Deduplicated(id)` when a deduplication key holds. | done |
| ADD-03 | A custom id must not be empty, all digits, contain `:`, or be the name of a part of the queue such as `wait`. A bad id fails before Redis is called. | done |
| ADD-04 | `delay` keeps the job in `delayed` until it is due. | done |
| ADD-05 | `priority` is 0 to 2,097,151. Lower runs first, 0 means none and runs before every prioritized job, and equal priorities are first in, first out. | done |
| ADD-06 | A bulk add returns one result per job, in input order. | done |
| ADD-07 | The payload is checked to be valid JSON, and against `max_payload_bytes` (default 1 MiB), before Redis is called. | done |
| ADD-08 | `lifo` puts a job ahead of the waiting jobs. | done |

## DED: deduplication

| ID | Requirement | Status |
|---|---|---|
| DED-01 | Without a TTL, a deduplication id is held until its job finishes or is removed. | done |
| DED-02 | With a TTL, the id is held for the TTL, even when the job has finished and its record is gone. | done |
| DED-03 | `replace` swaps in the newer job while the older one is delayed. | done |

## RUN: workers

| ID | Requirement | Status |
|---|---|---|
| RUN-01 | A worker runs jobs added by a peer producer and by bloodmq, and stores the result where a peer reads it. | done |
| RUN-02 | A worker with enough jobs runs exactly `concurrency` of them at once, from 1 (default) to 64. It refuses to start with any other number. | done |
| RUN-03 | An idle worker starts a new job without waiting for a polling interval. | done |
| RUN-04 | A held lock is renewed, so a job longer than `lock_ms` (default 30,000) runs once. | done |
| RUN-05 | When a lock is lost, the job is cancelled and its result is discarded. | done |
| RUN-06 | A job whose worker died returns to waiting. After more than `max_stalled` (default 1) recoveries it fails. | done |
| RUN-07 | A job past its timeout is cancelled and fails with a retryable error. | done |
| RUN-08 | Stopping takes no new jobs and waits up to `grace_ms` (default 25,000). It then cancels the rest, waits for their handlers to return, and only then releases them to waiting without using an attempt. | done |
| RUN-09 | A Redis failure does not end the worker. It retries with backoff and reports each failure. | done |

## RET: outcomes and retries

| ID | Requirement | Status |
|---|---|---|
| RET-01 | `attempts` (default 1) is the total number of runs. A failure with attempts left is retried. | done |
| RET-02 | Fixed backoff waits `delay`. Exponential waits `delay * 2^(n-1)` after failure `n`, capped. Jitter shortens a delay by at most the given fraction. | done |
| RET-03 | `FailPermanently` fails the job at once, whatever attempts are left. | done |
| RET-04 | `Delay` returns the job to `delayed` without using an attempt. | done |
| RET-05 | `RateLimit` pauses the queue for the given time and returns the job to waiting without using an attempt. | done |
| RET-06 | A failed job keeps its reason. A peer reads the same reason. | done |

## LIM: limits

| ID | Requirement | Status |
|---|---|---|
| LIM-01 | A worker limiter starts at most `max` jobs per `duration` over all workers of the queue. | done |
| LIM-02 | Global concurrency caps active jobs over all workers of the queue. | done |

## KEE: retention

| ID | Requirement | Status |
|---|---|---|
| KEE-01 | Finished jobs are kept by count, by age, or not at all, separately for completed and failed. | done |
| KEE-02 | By default 1,000 completed and 5,000 failed jobs are kept. | done |

## SCH: schedulers

| ID | Requirement | Status |
|---|---|---|
| SCH-01 | Upserting by id is idempotent. Upserting an unchanged scheduler does not add a run. | done |
| SCH-02 | `every` runs at a fixed interval. | done |
| SCH-03 | A cron pattern with five or six fields and an IANA time zone fires at the same instants as the peer, including across daylight saving changes. | done |
| SCH-04 | bloodmq and peer workers each advance schedulers created by the other. | done |
| SCH-05 | Schedulers can be listed, read and removed. | done |
| SCH-06 | An unsupported pattern or time zone fails when the scheduler is created. | done |

## FLO: flows

| ID | Requirement | Status |
|---|---|---|
| FLO-01 | A tree of jobs over several queues is added atomically. A parent runs after its children. | done |
| FLO-02 | A parent reads its children's results. | done |
| FLO-03 | Every child states a failure policy: fail the parent, run the parent anyway, ignore, or wait. | done |

## QUE: queue management

| ID | Requirement | Status |
|---|---|---|
| QUE-01 | Counts per state match the peer's. | done |
| QUE-02 | Jobs can be listed per state with paging, and read by id. | done |
| QUE-03 | Pausing stops new starts on every worker and leaves running jobs alone. | done |
| QUE-04 | One job can be retried, promoted or removed. A locked job cannot be removed. | done |
| QUE-05 | All failed jobs can be retried, all delayed jobs promoted, and old finished jobs cleaned. | done |
| QUE-06 | `obliterate` deletes a queue. It needs `force` when jobs are active. | done |

## STO: stores

| ID | Requirement | Status |
|---|---|---|
| STO-01 | Scripts are sent by hash. A missing script is loaded and the call is repeated once. | done |
| STO-02 | Connections are pooled and bounded. A broken connection is never reused. | done |
| STO-03 | The Redis store refuses an eviction policy other than `noeviction`, unless that check is turned off. | done |
| STO-04 | Every scenario of the conformance suite passes on the in-memory store and on Redis, and the same work leaves the same data in both. | done |
| STO-05 | On the in-memory store, delays, retries and schedules run in virtual time. | done |

## OBS: observability and privacy

| ID | Requirement | Status |
|---|---|---|
| OBS-01 | Worker events (started, completed, failed, retried, stalled, lock lost, store error) reach a sink the program provides. | done |
| OBS-02 | No event, log line or error made by bloodmq contains a job payload. | done |

## OUT: outbox

| ID | Requirement | Status |
|---|---|---|
| OUT-01 | A job recorded in a SQL transaction is added only if the transaction commits. | done |
| OUT-02 | A relay that crashes at any point loses no job and adds none twice, while the job record is kept. | done |

## WEB: dashboard

| ID | Requirement | Status |
|---|---|---|
| WEB-01 | The overview lists every queue with its counts and paused state, and updates by itself. A queue whose keys are damaged is marked, and does not hide the others. | done |
| WEB-02 | A queue page lists jobs per state with paging, and finds a job by id, by name or by payload text. | done |
| WEB-03 | A job page shows its payload, options, attempts, timeline, result, error and parent. | done |
| WEB-04 | Jobs can be retried, promoted and removed, one by one or as a selection. | done |
| WEB-05 | A queue can be paused and resumed, and its failed jobs retried together. | done |
| WEB-06 | Schedulers are listed with their next run and can be removed. | done |
| WEB-07 | A flow is shown as a tree. | done |
| WEB-08 | Building the dashboard requires an access policy. Without `Read` nothing is served, and without `Write` no action is accepted. | done |
| WEB-09 | Configured field names are redacted on the server, at any depth. A search never matches a redacted value. | done |
| WEB-10 | A state change is refused unless it comes from the same origin. Job data is never interpreted as HTML. | done |
| WEB-11 | The dashboard works by keyboard, in light and dark mode, and on a phone. | done |
