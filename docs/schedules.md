# Schedules

A schedule adds a job at each of its times. It lives in Redis, so it goes on whichever worker is
running, and no separate process is needed.

```blood
/// Call this each time that the program starts. Schedules that have not changed stay as they are.
fn plan(q: bloodmq.Queue) needs { bloodmq.Store, bloodmq.Zones, std.sys.Clock } fails { bloodmq.Error } {
    let _ = q.upsert_schedule(bloodmq.Schedule {
        id: "weekly-report"
        cadence: .Cron { pattern: "0 9 * * 1", zone: "UTC" }
        job: bloodmq.NewJob.of("report", "weekly")
    })?
    let _ = q.upsert_schedule(bloodmq.Schedule {
        id: "sync"
        cadence: .Every(900_000)
        job: bloodmq.NewJob.of("sync", "all").with(bloodmq.JobOptions { attempts: 3 })
    })?
}
```

| Field | |
|---|---|
| `id` | Names the schedule. The same id again replaces it. |
| `cadence` | `.Every(ms)`, where the first run is at once, or `.Cron { pattern, zone }`. |
| `job` | Each run is a copy of this. It must not have an id, a delay or a `dedup`. |
| `limit` | Most runs in all. |
| `start_ms`, `end_ms` | When it begins and ends, in milliseconds since 1970. |

## Cron

    ┌───────────── second (optional, 0-59)
    │ ┌─────────── minute (0-59)
    │ │ ┌───────── hour (0-23)
    │ │ │ ┌─────── day of the month (1-31)
    │ │ │ │ ┌───── month (1-12)
    │ │ │ │ │ ┌─── day of the week
    0 0 9 * * 1

`zone` is a name such as `Europe/Oslo` or `Asia/Tokyo`, and daylight saving time is followed. `L`, `W`
and `#` are refused when you create the schedule.

## Good to know

- The next run is placed when a worker starts the current one. If no worker runs for a while, the runs
  in between are left out and do not pile up.
- `Queue.schedules` lists them, `get_schedule` reads one, and `remove_schedule` removes one.
- A schedule that is no longer in your code is still in Redis. Remove it with `remove_schedule`, or in
  the dashboard.

![The schedulers of a queue in the dashboard](images/schedules.png)
