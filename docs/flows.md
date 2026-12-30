# Flows

A flow is a job that runs after other jobs. They can be on different queues, and children can have
children. All of them are added together, or none.

```blood
/// Renders the parts of a film on one queue, and then joins them on another.
fn render(render: bloodmq.Queue, join: bloodmq.Queue, film: str, parts: Vec<str>) -> bloodmq.AddedFlow needs { bloodmq.Store, std.sys.Clock, std.sys.Random } fails { bloodmq.Error } {
    bloodmq.add_flow(bloodmq.Flow {
        queue: join.clone()
        job: bloodmq.NewJob.of("join", film.clone()).with(bloodmq.JobOptions { id: film.clone() })
        children: parts.map({ part => bloodmq.Child {
            flow: bloodmq.Flow { queue: render.clone(), job: bloodmq.NewJob.of("render", part).with(bloodmq.JobOptions { id: "$film-$part" }) }
            on_failure: .FailParent
        } })
    })?
}
```

The parent reads what its children returned. A handler that does this has `bloodmq.Store` among its
`needs`:

```blood
/// Reads what the children returned.
fn finished_parts(join: bloodmq.Queue, id: str) -> Vec<str> needs { bloodmq.Store } fails { bloodmq.Error } {
    let files: Vec<str> = []
    for child in join.children(id)? {
        if child.state is .Completed(result) { files.push(std.json.decode<str>(result) ?? "") }
    }
    files
}
```

## When a child fails

Each child says what its final failure means for the parent. There is no default, because a parent that
waits forever is easy to miss.

| `on_failure` | The parent |
|---|---|
| `.FailParent` | fails too. |
| `.RunParentNow` | runs at once, without waiting for the others. |
| `.Ignore` | runs when the others have finished. |
| `.Wait` | waits until the child has been retried and completes. |

## Good to know

- Jobs without an `id` get a random one.
- A flow can have up to 10,000 jobs. Redis does nothing else while it adds them, so keep big ones rare.
- A running job cannot add children to itself. Add the whole flow at once.

![A flow in the dashboard](images/flow.png)
