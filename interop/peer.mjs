// Drives the reference implementation for tests. Reads one JSON command, prints one JSON reply.
//   node peer.mjs '{"op":"add","queue":"q","jobs":[{"name":"n","data":{},"opts":{}}]}'
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { CronExpressionParser } = require('cron-parser');
const { Queue, Worker, FlowProducer, UnrecoverableError, DelayedError } = require('bullmq');

const url = new URL(process.env.BLOODMQ_TEST_REDIS ?? 'redis://127.0.0.1:26379');
const connection = { host: url.hostname, port: Number(url.port), maxRetriesPerRequest: null };
const cmd = JSON.parse(process.argv[2]);
const queue = new Queue(cmd.queue, { connection });
const plain = j => j && {
  id: j.id, name: j.name, data: j.data, opts: j.opts, attemptsMade: j.attemptsMade,
  attemptsStarted: j.attemptsStarted, failedReason: j.failedReason, returnvalue: j.returnvalue,
  stacktrace: j.stacktrace, processedBy: j.processedBy, delay: j.delay, priority: j.priority,
};

const ops = {
  add: async () => (await queue.addBulk(cmd.jobs)).map(j => j.id),
  get: async () => {
    const j = await queue.getJob(cmd.id);
    return j ? { ...plain(j), state: await j.getState() } : null;
  },
  counts: () => queue.getJobCounts(),
  list: async () => (await queue.getJobs(cmd.states, cmd.start ?? 0, cmd.end ?? -1)).map(plain),
  // Runs jobs until `count` have finished. `script` maps a job name to what its handler does.
  work: () => new Promise((resolve, reject) => {
    const seen = [];
    const worker = new Worker(cmd.queue, async (job, token) => {
      seen.push({ id: job.id, name: job.name, data: job.data, attempt: job.attemptsMade + 1 });
      const act = (cmd.script ?? {})[job.name] ?? {};
      if (act.sleep) await new Promise(r => setTimeout(r, act.sleep));
      if (act.fail) throw new Error(act.fail);
      if (act.dead) throw new UnrecoverableError(act.dead);
      if (act.delay) { await job.moveToDelayed(Date.now() + act.delay, token); throw new DelayedError(); }
      return act.result ?? null;
    }, { connection, concurrency: cmd.concurrency ?? 1, ...(cmd.worker ?? {}) });
    let left = cmd.count;
    const finished = async () => { if (--left === 0) { await worker.close(); resolve(seen); } };
    worker.on('completed', finished);
    worker.on('failed', job => { if (job?.finishedOn) finished(); });
    worker.on('error', reject);
    setTimeout(() => reject(new Error(`timed out with ${left} jobs left`)), cmd.timeout ?? 15000).unref();
  }),
  scheduler: () => queue.upsertJobScheduler(cmd.id, cmd.repeat, cmd.template).then(plain),
  schedulers: () => queue.getJobSchedulers(0, -1, true),
  flow: async () => {
    const flow = new FlowProducer({ connection });
    const tree = await flow.add(cmd.tree);
    await flow.close();
    const ids = n => ({ id: n.job.id, queue: n.job.queueName, children: (n.children ?? []).map(ids) });
    return ids(tree);
  },
  // The next `n` instants of each pattern in each zone after each start.
  cron: async () => cmd.patterns.flatMap(pattern => cmd.zones.flatMap(tz => cmd.starts.map(start => {
    const next = [];
    let at = start;
    for (let i = 0; i < cmd.n; i++) {
      try { at = CronExpressionParser.parse(pattern, { tz, currentDate: new Date(at) }).next().getTime(); } catch (e) { process.stderr.write(`${pattern} ${tz} ${at}: ${e.message}\n`); break; }
      next.push(at);
    }
    return { pattern, tz, start, next };
  }))),
  // Takes one job and dies while running it.
  die: () => new Promise(() => {
    new Worker(cmd.queue, async () => process.kill(process.pid, 'SIGKILL'), { connection, lockDuration: 1000, stalledInterval: 500 });
  }),
  // Lets a peer worker run for `ms`, and returns the ids of the jobs that it completed.
  run: async () => {
    const seen = [];
    const worker = new Worker(cmd.queue, async job => { seen.push(job.id); return null; }, { connection });
    await new Promise(r => setTimeout(r, cmd.ms));
    await worker.close();
    return seen;
  },
  children: async () => (await queue.getJob(cmd.id)).getChildrenValues(),
};
try {
  const reply = await ops[cmd.op]();
  await queue.close();
  // Exiting before the pipe has taken everything would cut a long reply.
  process.stdout.write(JSON.stringify(reply ?? null), () => process.exit(0));
} catch (e) {
  process.stderr.write(String(e?.stack ?? e));
  process.exit(1);
}
