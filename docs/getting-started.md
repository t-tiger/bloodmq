# Getting started

You need [Blood](https://github.com/anomalyco/blood) 0.0.28, and Redis or Valkey.

## 1. Install

```sh
blood new app && cd app
```

Blood asks a program to approve what each package may do, such as using the network. Put this into
`package.blood`:

```blood
Package {
    name: "app"
    version: "0.1.0"
    entry: "app.main"
    deps: [
        Dep { name: "bloodmq", source: .Git { url: "https://github.com/t-tiger/bloodmq.git", tag: "v0.2.0", path: "core" }, caps: [.Clock, .Fs, .Random, .Scheduler] }
        Dep { name: "bloodmq.redis", source: .Git { url: "https://github.com/t-tiger/bloodmq.git", tag: "v0.2.0", path: "redis" }, caps: [.Clock, .Fs, .Net, .Random, .Scheduler] }
        Dep { name: "bloodmq.sim", source: .Git { url: "https://github.com/t-tiger/bloodmq.git", tag: "v0.2.0", path: "sim" }, caps: [.Clock, .Fs, .Random, .Scheduler] }
        Dep { name: "tls", source: .Blood, caps: [.Fs] }
    ]
    grants: [
        Grant { source: .Blood, via: ["bloodmq", "schedule"], caps: [.Clock] }
        Grant { source: .Blood, via: ["bloodmq", "time"], caps: [.Fs] }
        Grant { source: .Blood, via: ["bloodmq.redis", "redis"], caps: [.Clock, .Fs, .Net, .Random] }
        Grant { source: .Blood, via: ["bloodmq.redis", "redis", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```

Then fetch the packages:

```sh
blood pkg lock
```

| Package | What it is for |
|---|---|
| `bloodmq` | Queues, workers, schedules and flows |
| `bloodmq.redis` | Keeps the queues in Redis or Valkey |
| `bloodmq.sim` | Keeps the queues in memory, for tests |
| `bloodmq.ui` | The [dashboard](dashboard.md) |
| `bloodmq.outbox` | Jobs that belong to a [SQL transaction](transactions.md) |

## 2. Write a handler

A handler is your code. It gets a job, and returns what became of it:

```blood
@derive(std.Json)
struct Welcome { user_id: u64 }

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

## 3. Add a job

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

## 4. Run a worker

`needs` lists what a function uses, and `main` provides it. Here that is the real clock and network,
TLS for a `rediss://` address, a Redis server, and the two layers of this program:

```blood
pub fn main() fails { bloodmq.Error, bloodmq.StoreError, std.sys.IoError } {
    let url = provide { std.sys.Host } { std.sys.Env.var("REDIS_URL") } ?? "redis://127.0.0.1:6379/0"
    provide { std.sys.Host, std.tasks.PoolTasks, tls.Unaudited, bloodmq.redis.Server(bloodmq.redis.Config { url }), bloodmq.Zones.System, Print, Mailer } {
        let q = bloodmq.Queue.new("mail")?
        let _ = welcome(q, 7)?
        work(q, bloodmq.WorkerConfig { concurrency: 10 })?
    }
}
```

[`examples/quickstart/main.blood`](../examples/quickstart/main.blood) is this program as one file,
with `Print`, which shows what happens, and `work`, which stops cleanly on Ctrl-C and SIGTERM. Copy it
to `main.blood`, change its first line of code to `namespace app`, and run it:

```sh
blood run
```

    Event.Started { queue: mail, id: welcome-7, name: welcome, attempt: 1 }
    Event.Completed { queue: mail, id: welcome-7, name: welcome, run_ms: 0 }

## 5. Test it

The same file ends with a test. It needs no Redis, and an hour of retries passes in milliseconds:

```sh
blood test
```

[Testing](testing.md) explains how that works.

## 6. Look at it

From a copy of this repository, see the queues of any program in the browser:

```sh
ACCESS=write blood run bloodmq.dashboard.main
```

It prints its address, <http://127.0.0.1:8790>. [Dashboard](dashboard.md) shows how to put it into
your own program.

## Next

- [Jobs](jobs.md): when a job runs, and how often
- [Workers](workers.md): the other outcomes, and limits
- [Production](production.md): read this before you deploy
