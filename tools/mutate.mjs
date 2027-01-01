// Breaks the code on purpose, one place at a time, and checks that the tests notice.
// Usage: node tools/mutate.mjs [TEXT...]   where TEXT selects breakages by requirement id.
//
// It works on copies and never changes this tree. The Redis server on port 26379 must be running, and
// PostgreSQL on port 26432 for OUT-02.
import { execFile, execFileSync } from 'node:child_process';
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// [requirement, file, text, replacement, tests to run]
const breaks = [
  ['ADD-07', 'core/add.blood', 'check_job(job, q.max_payload_bytes)?\n    placed_call', 'placed_call', 'ADD-07'],
  ['RUN-02', 'core/worker.blood', 'priv const MAX_CONCURRENCY: u64 = 64', 'priv const MAX_CONCURRENCY: u64 = 65', 'RUN-02'],
  ['RUN-02', 'core/worker.blood', 'for_n_unordered(shop.config.concurrency, shop.config.concurrency,', 'for_n_unordered(shop.config.concurrency, std.num.min(shop.config.concurrency, 63),', 'RUN-02'],
  ['RUN-04', 'core/worker.blood', '{ renew_locks(shop, slots) }', '{ }', 'RUN-04'],
  ['RUN-05', 'core/worker.blood', 'interrupt(mut v[h.0], .LockLost)', '()', 'RUN-05'],
  ['RUN-06', 'core/worker.blood', '                recover_stalled(shop)\n', '', 'RUN-06'],
  ['RUN-07', 'core/worker.blood', 'interrupt(mut v[slot], .TimedOut)', '()', 'RUN-07'],
  ['RUN-08', 'core/worker.blood', 'interrupt(mut v[i], .Stopping)', '()', 'RUN-08'],
  ['RET-01', 'core/worker.blood', 'if failures >= attempts_of(own)', 'if failures > attempts_of(own)', 'RET-01'],
  ['RET-02', 'core/job.blood', 'std.num.min(wait * 2, MAX_BACKOFF_MS)', 'std.num.min(wait * 3, MAX_BACKOFF_MS)', 'RET-02'],
  ['RET-03', 'core/worker.blood', '.FailPermanently(reason) => (finish(shop, job, token, "failed"', '.FailPermanently(reason) => (finish(shop, job, token, "completed"', 'RET-03'],
  ['SCH-04', 'core/schedule.blood', 'repeat.push("every", json_u64(ms))', 'repeat.push("every", json_u64(ms * 2))', 'SCH-04'],
  ['SCH-03', 'core/cron.blood', 'if gap > 0 {', 'if gap > 86_400 {', 'SCH-03'],
  ['SCH-03', 'core/worker.blood', 'std.num.min(due - now, shop.config.idle_wait_ms)', 'shop.config.idle_wait_ms', 'SCH-03'],
  ['STO-03', 'redis/layer.blood', 'if policy == "noeviction" { return }', 'if policy.len() > 0 { return }', 'STO-03'],
  ['OBS-02', 'core/worker.blood', '.Completed { queue, id, name, run_ms }', '.Completed { queue, id, name: result.clone(), run_ms }', 'OBS-02'],
  ['OUT-01', 'outbox/outbox.blood', 'job.options.delay_ms = std.u64.saturating_sub(job.options.delay_ms, waited)', 'job.options.delay_ms += waited * 0', 'OUT-01'],
  ['OUT-02', 'outbox/outbox.blood', 'named.options.id = try { "${std.Uuid.v4()?}" } catch { _ => fail bloodmq.Error.Invalid("no random numbers for an id") }', '()', 'OUT-02'],
  ['OUT-02', 'outbox/outbox.blood', 'sql.frag(" FOR UPDATE SKIP LOCKED")', 'sql.frag("")', '(postgres)'],
  ['WEB-08', 'ui/app.blood', 'if access != Access.Write { fail', 'if access == Access.None { fail', 'WEB-08'],
  ['WEB-08', 'ui/app.blood', 'if access == Access.None { return', 'if false { return', 'WEB-08'],
  ['WEB-09', 'ui/redact.blood', 'redact_value(values[i], hidden)', 'values[i].clone()', 'WEB-09'],
  ['WEB-09', 'ui/api.blood', 'let redacted = redact_text(j.data, hidden).encode()\n    if std.text.lower(redacted)', 'let redacted = j.data.clone()\n    if std.text.lower(redacted)', 'WEB-09'],
  ['WEB-10', 'ui/app.blood', 'return site == "same-origin"', 'return site != "cross-site"', 'WEB-10'],
];

const picked = process.argv.slice(2);
const todo = breaks.filter(([id]) => !picked.length || picked.some(p => id.includes(p)));
const base = mkdtempSync(join(tmpdir(), 'bloodmq-mutate-'));
let missed = 0;

const test = (cwd, ...tests) => new Promise(done => execFile('blood', ['test', '--db', '.cache/main', ...tests.flatMap(t => ['-k', t])], { cwd, maxBuffer: 1 << 28 }, (_, out, err) => done(out + err)));

const count = (out, name) => Number(new RegExp(`${name}=(\\d+)`).exec(out)?.[1] ?? 0);

const mainDb = join(root, '.cache/main');
// Warm `.cache/main` once so every mutation copy starts with pre-compiled dependencies and scripts.
execFileSync('blood', ['check', '--db', '.cache/main'], { cwd: root, stdio: 'ignore' });

function copy(name) {
  const dir = join(base, name);
  cpSync(root, dir, { recursive: true, filter: p => !/\/(\.cache|node_modules|docs)$/.test(p) });
  if (existsSync(mainDb)) {
    mkdirSync(join(dir, '.cache'), { recursive: true });
    cpSync(mainDb, join(dir, '.cache/main'), { recursive: true, mode: constants.COPYFILE_FICLONE });
  }
  symlinkSync(join(root, 'interop/node_modules'), join(dir, 'interop/node_modules'));
  return dir;
}

// Without a breakage the same tests must pass, or a failure would prove nothing.
async function control(fault) {
  const tests = [...new Set(todo.filter(b => alone.includes(b) === fault).map(b => b[4]))];
  if (!tests.length) return;
  const out = await test(copy(`control-${fault}`), ...tests);
  if (count(out, 'failed') || count(out, 'refused') || !count(out, 'passed')) throw new Error(`the tests fail without a breakage:\n${out.slice(0, 2000)}`);
  console.log(`control: ${count(out, 'passed')} tests pass without a breakage`);
}

async function check([id, file, from, to, tests], i) {
  const dir = copy(String(i));
  const text = readFileSync(join(dir, file), 'utf8');
  if (text.split(from).length !== 2) { missed++; console.log(`STALE  ${id} ${file}: the text to break occurs ${text.split(from).length - 1} times`); return; }
  writeFileSync(join(dir, file), text.replace(from, () => to));
  const out = await test(dir, tests);
  rmSync(dir, { recursive: true, force: true });
  const verdict = count(out, 'refused') || !count(out, 'executed') ? 'BROKEN' : count(out, 'failed') ? 'caught' : 'MISSED';
  if (verdict !== 'caught') missed++;
  console.log(`${verdict} ${id} ${file}: ${JSON.stringify(from.trim().slice(0, 70))}${verdict === 'BROKEN' ? `\n${out.slice(0, 900)}` : ''}`);
}

// Fault tests use fixed ports, so those breakages run one after the other.
const alone = todo.filter(b => b[0] === 'STO-03' || b[0] === 'RUN-06');
try {
  await Promise.all([control(true), control(false)]);
  const queue = todo.filter(b => !alone.includes(b));
  const lane = async items => { while (items.length) { const b = items.shift(); await check(b, breaks.indexOf(b)); } };
  await Promise.all([lane([...alone]), lane(queue), lane(queue), lane(queue), lane(queue)]);
  console.log(missed ? `${missed} of ${todo.length} breakages were not caught` : `all ${todo.length} breakages were caught`);
} finally { rmSync(base, { recursive: true, force: true }); }
if (missed) process.exitCode = 1;
