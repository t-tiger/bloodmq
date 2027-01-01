// Runs every check: generated files, types, and all tests, a few commands at a time.
// Usage: node tools/test.mjs [--no-install] [--part=real|virtual] [TEXT...]
// TEXT selects tests whose name contains it. --no-install leaves out tools/install-test.mjs.
// --part=real runs only the tests that use real time, --part=virtual only the rest. Both leave out the
// installation. CI runs the three on machines of their own.
//
// It starts a private Redis server on port 26379, and PostgreSQL in Docker on port 26432. The fault
// tests start their own servers, from 26381 on, and the browser checks theirs, from 26390 on.
// It runs one command for each processor core at a time, or as many as JOBS says.
import { execFile, spawn } from 'node:child_process';
import { constants, cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = ['quickstart', 'embedded', 'demo', 'dashboard'];
// All build results are in .cache, so that CI can keep them for the next run.
const MAIN = ['--db', '.cache/main'];
// Every run is a real one: Blood would otherwise repeat the verdict of an unchanged test.
process.env.BLOOD_NO_VERDICT_CACHE = '1';
const run = (cmd, args) => new Promise(done => {
  const started = Date.now();
  execFile(cmd, args, { cwd: root, maxBuffer: 1 << 28 }, (error, stdout, stderr) =>
    done({ ok: !error, out: stdout + stderr, stdout, seconds: (Date.now() - started) / 1000 }));
});
// One heavy command for each core at a time. A test that has to share its core can run out of time.
// Commands start in the order in which they are given. One that uses more cores says so with `cores`.
const slots = Number(process.env.JOBS) || Math.max(2, availableParallelism());
let free = slots;
const queue = [];
const next = () => { while (queue.length && queue[0].cores <= free) { const q = queue.shift(); free -= q.cores; q.start(); } };
async function runInTurn(cmd, args, cores = 1) {
  cores = Math.min(cores, slots);
  await new Promise(start => { queue.push({ cores, start }); next(); });
  try { return await run(cmd, args); } finally { free += cores; next(); }
}
const listening = port => new Promise(done => {
  const socket = connect(port, '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); done(true); });
  socket.on('error', () => done(false));
});

const dir = mkdtempSync(join(tmpdir(), 'bloodmq-'));
const servers = [];
async function serve(port) {
  if (await listening(port)) {
    console.log(`using the Redis server that already listens on ${port}`);
    return;
  }
  servers.push(spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no', '--dir', dir], { stdio: 'ignore' }));
  for (let i = 0; i < 100 && !(await listening(port)); i++) await new Promise(r => setTimeout(r, 50));
}

// Returns whether a PostgreSQL server is there. Without Docker its tests are left out, and that is said.
let container;
async function postgres() {
  if (await listening(26432)) { console.log('using the PostgreSQL server that already listens on 26432'); return true; }
  const r = await run('docker', ['run', '--rm', '-d', '-p', '127.0.0.1:26432:5432', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17-alpine']);
  if (!r.ok) return false;
  // While it fetches the image, Docker writes about that to stderr.
  container = r.stdout.trim();
  // The image starts the server twice. Only the second one listens on TCP.
  for (let i = 0; i < 150; i++) {
    if ((await run('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1'])).ok) return true;
    await new Promise(done => setTimeout(done, 200));
  }
  return false;
}

const flags = process.argv.slice(2).filter(a => a.startsWith('--'));
const wanted = process.argv.slice(2).filter(a => !a.startsWith('--'));
for (const f of flags) if (!['--no-install', '--part=real', '--part=virtual'].includes(f)) throw new Error(`Unknown option ${f}`);
const part = name => !flags.some(f => f.startsWith('--part=')) || flags.includes(`--part=${name}`);
const installs = !wanted.length && !flags.length;
let failed = false;
const report = (name, r, always) => {
  if (!r.ok) failed = true;
  if (!r.ok || always) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${name} (${r.seconds.toFixed(1)} s)`);
  if (!r.ok) console.log(r.out.split('\n').filter(l => !/^\s*(local|arg)\d+ = |rerun/.test(l)).join('\n'));
};

try {
  await serve(26379);
  const checks = [['generated scripts', 'gen-scripts.mjs'], ['generated tests', 'gen-conformance.mjs'], ['generated assets', 'gen-assets.mjs'], ['requirements', 'trace.mjs'], ['diagrams', 'gen-images.mjs'], ['docs', 'check-docs.mjs']];
  const results = await Promise.all([run('blood', ['check', ...MAIN]), ...checks.map(([, file]) => run('node', [join('tools', file), '--check']))]);
  report('types', results[0], true);
  checks.forEach(([name], i) => report(name, results[i + 1], true));
  if (!results[0].ok) process.exitCode = 1;
  else {
    const list = await run('blood', ['test', ...MAIN, '--list', ...wanted.flatMap(t => ['-k', t])]);
    let names = [...list.out.matchAll(/^bloodmq\.(?:tests|quickstart|embedded|guide)\.(.*) \(depth/gm)].map(m => m[1]);
    names = names.filter(n => part(n.endsWith('(sim)') ? 'virtual' : 'real'));
    if (names.some(n => n.endsWith('(postgres)')) && !(await postgres())) {
      names = names.filter(n => !n.endsWith('(postgres)'));
      console.log('SKIP the PostgreSQL tests, because Docker did not start one');
    }
    const faults = names.filter(n => n.endsWith('(faults)'));
    const sims = names.filter(n => n.endsWith('(sim)'));
    const others = names.filter(n => !faults.includes(n) && !sims.includes(n));
    // Each command builds the code for itself, so a few big ones finish sooner than many small ones.
    // Hash-based sharding keeps test-to-shard assignment stable across additions and deletions.
    const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
    const split = (items, n) => {
      const buckets = Array.from({ length: n }, () => []);
      for (const item of items) buckets[hash(item) % n].push(item);
      return buckets;
    };
    const simShards = process.env.CI ? 3 : Math.min(6, Math.max(3, Math.floor(slots / 2)));
    const shards = [['redis', others], ['faults', faults], ...split(sims, simShards).map((s, i) => [`sim ${i + 1}`, s])].filter(([, s]) => s.length);
    let passed = 0;
    const mainDb = join(root, '.cache/main');
    const shard = async ([name, tests]) => {
      const dbRel = join('.cache', name.replace(' ', '-'));
      const dbAbs = join(root, dbRel);
      if (!existsSync(dbAbs) && existsSync(mainDb)) cpSync(mainDb, dbAbs, { recursive: true, mode: constants.COPYFILE_FICLONE });
      const r = await runInTurn('blood', ['test', '--db', dbRel, ...tests.flatMap(t => ['-k', t])]);
      const n = Number(/passed=(\d+)/.exec(r.out)?.[1] ?? 0);
      passed += n;
      if (n < tests.length) r.ok = false;
      report(`${name}: ${n} of ${tests.length} passed`, r, true);
    };
    let none = false;
    const dashBin = join(dir, 'dashboard');
    const browser = async () => {
      const ui = await runInTurn('node', [join('tools', 'ui-test.mjs'), `--bin=${dashBin}`, ...wanted]);
      none = / 0 of 0 /.test(` ${ui.out}`);
      if (none) ui.ok = true;
      report(`browser: ${ui.out.trim().split('\n').pop()}`, ui, true);
    };
    // `blood check` also reads test files, so only a build shows that a program works without them.
    // They share one database, which serves one build at a time.
    const builds = async () => {
      for (const e of EXAMPLES) {
        const out = join(dir, e);
        if (e === 'dashboard' && existsSync(out)) continue;
        report(`build ${e}`, await runInTurn('blood', ['build', ...MAIN, `bloodmq.${e}.main`, '-o', out]), true);
      }
    };
    const install = async () => report('installed in other projects', await runInTurn('node', [join('tools', 'install-test.mjs')], 3), true);
    // Some tests measure how late a job starts, so nothing heavy runs next to those that use real time.
    const timed = shards.filter(([name]) => !name.startsWith('sim'));
    await Promise.all([...timed.map(shard), part('real') && browser()]);
    await Promise.all([...shards.filter(s => !timed.includes(s)).map(shard), part('virtual') && builds(), installs && install()]);
    console.log(`${passed} of ${names.length} tests passed`);
    if (names.length === 0 && none) failed = true;
  }
} finally {
  for (const s of servers) s.kill();
  if (container) await run('docker', ['stop', '-t', '1', container]);
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
