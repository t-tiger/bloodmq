# Dashboard

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-dark.png">
  <img src="images/dashboard-light.png" alt="The overview says which queues have failed jobs, fall behind or are paused, and lists the counts of each queue.">
</picture>

The overview begins with what needs your attention. From there you get to the failed jobs, and to the
reason and payload of each. You can retry, promote and remove jobs, one by one or as a selection, and
pause a queue. It works with a keyboard, on a phone, and in light and dark.

It shows every queue in the BullMQ v6 format, also those of programs that do not use bloodmq.

## Try it

```sh
git clone https://github.com/t-tiger/bloodmq.git && cd bloodmq
blood run bloodmq.demo.main
```

This runs workers on made-up jobs, on the Redis server at `REDIS_URL` or `redis://127.0.0.1:6379/0`,
under the prefix `demo`. Open <http://127.0.0.1:8790>.

## On its own

```sh
ACCESS=read REDIS_URL=redis://127.0.0.1:6379/0 blood run bloodmq.dashboard.main
```

| Variable | Default | |
|---|---|---|
| `ACCESS` | none, required | `read`, or `write` to allow actions |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` | |
| `PORT` | 8790 | |
| `PREFIX` | `bull` | The prefix of the queues |
| `QUEUES` | all | Names, with commas between them |
| `REDACT` | | More payload fields to hide, with commas between them |
| `BASE` | | The path that it lives under, such as `/queues` |

It listens on 127.0.0.1 only and does not know who is asking. Put a proxy in front of it that does.

## In your program

Add these to the `deps` of [your `package.blood`](getting-started.md#1-install), and run
`blood pkg lock`:

```blood
        Dep { name: "bloodmq.ui", source: .Git { url: "https://github.com/t-tiger/bloodmq.git", tag: "v0.2.0", path: "ui" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
```

You decide for each request who may read and who may act. There is no default for this:

```blood
/// Decides by a header that the proxy in front of this program sets, and that no one else can set.
/// A program with sessions would look at its session here.
layer StaffOnly: bloodmq.ui.Gate {
    fn access(req: http.Request) -> bloodmq.ui.Access {
        match req.header("X-Role") ?? "" {
            "admin" => .Write
            "support" => .Read
            _ => .None
        }
    }
}
```

Then add its routes next to your own:

```blood
layer Site: http.App needs { bloodmq.Store, bloodmq.ui.Gate, std.sys.Clock } {
    fn routes(mut b: http.RouterBuilder) fails { http.RouteConflict } {
        b.add(.Get, "/", HOME)?
        bloodmq.ui.add_routes(mut b, dashboard(), QUEUES)?
    }
    fn handle(mut req: http.Request) -> http.Response {
        if http.unmatched_response(req) is .Some(answer) { return answer }
        if req.route_id() == HOME { return http.Response.text(200, "Hello") }
        bloodmq.ui.respond(req, dashboard(), QUEUES)
    }
}
```

[`examples/embedded`](../examples/embedded/main.blood) is the whole program, with a test of who gets in.

If Redis holds much other data, name your queues in `Config.queues`. Otherwise the dashboard walks
through all keys to find them.

## Hidden fields

Fields named `password`, `token`, `secret`, `api_key`, `authorization`, `cookie` and the like are
replaced with `[redacted]` before an answer leaves the server, at any depth. `Config.redact` changes the
list, and `bloodmq.ui.default_redact()` returns the usual one to add to.

The reason that a handler gives for a failure is shown as it is.

## A failed job

![A failed job with its reason, its payload with a hidden password, and its timeline](images/job.png)

## On a phone

<img src="images/phone.png" alt="The overview on a phone" width="300">
