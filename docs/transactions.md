# SQL transactions

A job that is added before a transaction commits can run too early, or for a change that was undone. A
job that is added after the commit is lost when the program stops in between.

`bloodmq.outbox` solves both. It writes the job into a table in the same transaction, and a relay moves
it to its queue after the commit:

```blood
/// The order and its job are both there after the commit, or neither is.
fn place_order(q: bloodmq.Queue, invoice: Invoice) -> str needs { sql.Db, std.sys.Clock, std.sys.Random } fails { bloodmq.Error, sql.Error } {
    sql.tx_write({ mut tx =>
        let _ = tx.exec(sql"INSERT INTO orders (id, email) VALUES (${invoice.order.to_i64()}, ${invoice.email})")?
        bloodmq.outbox.record(tx, q, bloodmq.NewJob.of("invoice", invoice))?
    })?
}

/// Moves recorded jobs to their queues until `stop` is cancelled. Run it next to a worker.
fn relay(stop: std.tasks.CancelSource) needs { bloodmq.Store, sql.Db, std.Log, std.sys.Clock, std.tasks.Tasks } {
    bloodmq.outbox.run(bloodmq.outbox.Config { idle_ms: 200 }, stop)
}
```

## Set it up

1. Add these to the `deps` of [your `package.blood`](getting-started.md#1-install):

   ```blood
        Dep { name: "bloodmq.outbox", source: .Git { url: "https://github.com/t-tiger/bloodmq.git", tag: "v0.2.0", path: "outbox" }, caps: [.Clock, .Fs, .Random, .Scheduler] }
        Dep { name: "sql", source: .Blood, caps: [.Clock] }
   ```

   Add the database too, with `blood pkg add sql.pg` or `blood pkg add sql.sqlite`. It prints what you
   have to approve.
2. Create the table with your other migrations. `bloodmq.outbox.create_table_sql(dialect)` returns the
   statement for PostgreSQL or SQLite.
3. Run `bloodmq.outbox.run` in at least one program. Several can run at once.

## Good to know

- The job gets its id when it is recorded, so a relay that stops halfway adds no job twice. This holds
  while the queue keeps the record of the job, and `record` therefore refuses `Keep.None`.
- A `delay_ms` counts from the time of recording.
- `idle_ms` is about how late a job can be.
