// Uses the dashboard in a real browser. The jobs come from the reference BullMQ.
// Usage: node tools/ui-test.mjs [TEXT...]   It starts its own Redis server and dashboards.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { Queue, Worker, FlowProducer } = createRequire(join(root, 'interop/peer.mjs'))('bullmq');
const [REDIS, WRITE, READ, OUTAGE_REDIS, OUTAGE] = [26390, 26391, 26392, 26393, 26394];
const connection = { host: '127.0.0.1', port: REDIS, maxRetriesPerRequest: null };
const HOSTILE = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const checks = [];
const check = (name, run) => checks.push({ name, run });
// Returns when the page has seen the change, so that a check does not look at the page before it.
const go = (page, hash) => page.eval(`new Promise(done => { if (location.hash === ${JSON.stringify(hash)}) return done(); addEventListener('hashchange', () => setTimeout(done), { once: true }); location.hash = ${JSON.stringify(hash)}; })`);
const text = page => page.eval('document.body.innerText');
const button = name => `[...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(name)} && b.offsetParent !== null)`;
const row = name => `[...document.querySelectorAll('[data-row]')].find(r => r.innerText.includes(${JSON.stringify(name)}))`;
const says = (page, words) => page.until(`document.body.innerText.includes(${JSON.stringify(words)})`);

// A queue of its own for each check, so that they can run at the same time.
async function make(name, jobs = []) {
  const queue = new Queue(name, { connection });
  if (jobs.length) await queue.addBulk(jobs); else await queue.waitUntilReady();
  return queue;
}
// Runs `count` jobs with the reference worker.
async function finish(name, count, handle) {
  await new Promise(done => {
    const worker = new Worker(name, handle, { connection });
    const one = () => { if (--count === 0) worker.close().then(done); };
    worker.on('completed', one);
    worker.on('failed', one);
  });
}
const fail = async () => { throw new Error('The printer is on fire'); };

check('WEB-01 the overview says what is wrong, and updates by itself', async open => {
  const q = await make('over', [{ name: 'a', data: {} }]);
  const page = await open(WRITE, '');
  await page.until(row('over'));
  assert.equal(await page.eval(`${row('over')}.querySelector('.backlog b').textContent`), '1');
  await q.addBulk([{ name: 'b', data: {} }, { name: 'c', data: {} }]);
  await page.until(`${row('over')}.querySelector('.backlog b').textContent === '3'`);
  await q.pause();
  await page.until(`${row('over')}.innerText.includes('Paused')`);
  await make('fails-1', [{ name: 'x', data: {} }]);
  await finish('fails-1', 1, fail);
  await page.until(`document.querySelector('.verdict').innerText.includes('failed in')`);
  // The chart answers a pointer with a number and a time.
  const box = await page.eval(`(() => { const b = ${row('over')}.querySelector('.spark').getBoundingClientRect(); return [b.right - 2, b.y + 10]; })()`);
  await page.move(...box);
  await page.until(`${row('over')}.querySelector('output')?.textContent.startsWith('3 waiting at')`);
});

check('WEB-01 a queue that cannot be read is said, and the others are still there', async open => {
  await make('healthy', [{ name: 'a', data: {} }]);
  await make('broken');
  execFileSync('redis-cli', ['-p', String(REDIS), 'SET', 'bull:broken:wait', 'x']);
  const page = await open(WRITE, '');
  await page.until(`${row('broken')}?.innerText.includes('Cannot be read')`);
  await page.until(`document.querySelector('.verdict').innerText.includes('cannot be read')`);
  await page.until(row('healthy'));
});

check('WEB-02 paging and finding jobs', async open => {
  await make('many', Array.from({ length: 120 }, (_, i) => ({ name: i === 77 ? 'needle' : 'hay', data: { town: `Town ${i}` }, opts: { jobId: `job-${i}` } })));
  const page = await open(WRITE, '#/q/many/waiting');
  await says(page, '1 to 50 of 120');
  await page.click(button('Next'));
  await says(page, '51 to 100 of 120');
  await page.click(button('Next'));
  await says(page, '101 to 120 of 120');
  assert.equal(await page.eval(`${button('Next')}.disabled`), true);
  await page.key('/');
  for (const c of 'needle') await page.key(c);
  await says(page, '1 match in all 120 jobs');
  await says(page, 'job-77');
  await page.eval(`(() => { const f = document.getElementById('find'); f.value = 'town 5'; f.oninput({ target: f }); })()`);
  await says(page, '11 matches');
  await page.eval(`(() => { const f = document.getElementById('find'); f.value = 'zebra'; f.oninput({ target: f }); })()`);
  await says(page, 'No match for “zebra”');
});

check('WEB-03 a job page shows the whole story of the job', async open => {
  await make('story', [{ name: 'print', data: { page: 7 }, opts: { attempts: 2, jobId: 'p1' } }]);
  await finish('story', 2, fail);
  const page = await open(WRITE, '#/q/story/job/p1');
  for (const words of ['Why it failed', 'The printer is on fire', '2 of 2', '2 attempts', '"page"', 'Added', 'Last started', 'Failed']) await says(page, words);
  await page.click(`document.querySelector('.failure summary')`);
  await says(page, 'at Worker');
  // What is open stays open when the page updates.
  await sleep(2500);
  assert.equal(await page.eval(`document.querySelector('.failure details').open`), true);
  await go(page, '#/q/story/job/nobody');
  await says(page, 'This job is gone');
});

check('WEB-04 a selection is retried, and a removal asks first', async open => {
  const q = await make('select', ['s1', 's2', 's3'].map(jobId => ({ name: 'print', data: {}, opts: { jobId } })));
  await finish('select', 3, fail);
  const page = await open(WRITE, '#/q/select/failed');
  await page.click(`${row('s1')}.querySelector('.pick')`);
  await page.click(`${row('s2')}.querySelector('.pick')`);
  await says(page, '2 selected');
  await page.click(button('Retry'));
  await says(page, '2 jobs will run again.');
  await page.until(`document.querySelectorAll('[data-row]').length === 1`);
  assert.equal(await q.getWaitingCount(), 2);
  await page.click(`${row('s3')}.querySelector('.pick')`);
  await page.click(button('Remove'));
  await says(page, 'Remove 1 job?');
  // The safe answer has the focus.
  assert.equal(await page.eval('document.activeElement.textContent'), 'Cancel');
  await page.click(button('Cancel'));
  assert.equal(await q.getFailedCount(), 1);
  await page.click(button('Remove'));
  await page.click(button('Remove 1 job'));
  await says(page, 'Nothing has failed');
  assert.equal(await q.getFailedCount(), 0);
  await q.add('later', {}, { jobId: 'later', delay: 60_000 });
  await go(page, '#/q/select/job/later');
  await page.click(button('Run now'));
  await says(page, '1 job will run now.');
  assert.equal(await (await q.getJob('later')).getState(), 'waiting');
});

check('WEB-05 a queue is paused, resumed, and its failed jobs retried', async open => {
  const q = await make('valve', [{ name: 'a', data: {} }, { name: 'b', data: {} }]);
  await finish('valve', 2, fail);
  const page = await open(WRITE, '#/q/valve/failed');
  await page.click(button('Pause queue'));
  await says(page, 'valve is paused.');
  assert.equal(await q.isPaused(), true);
  await page.click(button('Resume queue'));
  await says(page, 'valve is running again.');
  assert.equal(await q.isPaused(), false);
  await page.click(button('Retry all failed'));
  await says(page, 'Nothing has failed');
  assert.equal(await q.getWaitingCount(), 2);
});

check('WEB-06 schedulers show their next run and can be removed', async open => {
  const q = await make('times');
  await q.upsertJobScheduler('nightly', { pattern: '30 2 * * *', tz: 'Asia/Tokyo' }, { name: 'report' });
  await q.upsertJobScheduler('often', { every: 90_000 }, { name: 'ping' });
  const page = await open(WRITE, '#/q/times/schedulers');
  for (const words of ['30 2 * * *', 'Asia/Tokyo', 'every 1 min 30 s', 'adds report', 'in ']) await says(page, words);
  await page.click(`${row('nightly')}.querySelector('button')`);
  await page.click(button('Remove scheduler'));
  await page.until(`!${row('nightly')}`);
  assert.deepEqual((await q.getJobSchedulers()).map(s => s.key), ['often']);
});

check('WEB-07 a flow is a tree with links', async open => {
  const flow = new FlowProducer({ connection });
  const child = (name, children) => ({ name, queueName: 'tree', opts: { jobId: name }, children });
  await flow.add({ name: 'whole', queueName: 'tree', opts: { jobId: 'whole' }, children: [child('left', [child('leaf')]), child('right')] });
  await flow.close();
  const page = await open(WRITE, '#/q/tree/job/leaf');
  await page.until(`document.querySelectorAll('.tree li').length === 4`);
  assert.equal(await page.eval(`document.querySelector('.tree [aria-current]').textContent`), 'leaf');
  assert.equal(await page.eval(`document.querySelector('.tree [aria-current]').closest('ul').parentNode.querySelector('a').textContent`), 'left');
  await page.click(`[...document.querySelectorAll('.tree a')].find(a => a.textContent === 'whole')`);
  await page.until(`document.querySelector('h1')?.innerText.startsWith('whole')`);
});

check('WEB-08 a reader sees no actions, also under a path of its own', async open => {
  await make('readonly', [{ name: 'a', data: {}, opts: { jobId: 'a' } }, { name: 'b', data: {}, opts: { delay: 60_000 } }]);
  const page = await open(READ, '#/q/readonly/delayed', { path: '/admin/queues' });
  await says(page, '1 to 1 of 1');
  assert.equal(await page.eval(`[...document.querySelectorAll('#main button, #main input[type=checkbox]')].map(b => b.textContent).join()`), 'Previous,Next');
  await go(page, '#/q/readonly/job/a');
  await says(page, 'Payload');
  assert.equal(await page.eval(`document.querySelectorAll('.title button').length`), 0);
});

check('WEB-09 hidden fields are not in the page', async open => {
  await make('secrets', [{ name: 'signup', data: { mail: 'a@example.com', nested: [{ Password: 'hunter2' }] }, opts: { jobId: 's' } }]);
  const page = await open(WRITE, '#/q/secrets/job/s');
  await says(page, '[redacted]');
  await says(page, 'a@example.com');
  assert.ok(!(await page.eval('document.documentElement.outerHTML')).includes('hunter2'));
});

check('WEB-10 job data is shown as text, never run', async open => {
  await make('hostile', [{ name: HOSTILE, data: { [HOSTILE]: HOSTILE }, opts: { jobId: `${HOSTILE.replaceAll('/', '')}` } }, { name: 'boom', data: HOSTILE }]);
  await finish('hostile', 2, async () => { throw new Error(HOSTILE); });
  const page = await open(WRITE, '#/q/hostile/failed');
  await page.until(`document.querySelectorAll('[data-row]').length === 2`);
  await page.click(`${row('<img')}.querySelector('a')`);
  await says(page, 'Why it failed');
  await says(page, HOSTILE);
  await sleep(200);
  assert.equal(await page.eval(`window.hacked ?? document.querySelectorAll('main img, main script').length`), 0);
});

check('WEB-11 everything can be done from the keyboard', async open => {
  await make('keys', ['k1', 'k2', 'k3'].map(jobId => ({ name: jobId, data: {}, opts: { jobId } })));
  await finish('keys', 3, fail);
  const page = await open(WRITE, '#/q/keys/failed');
  await page.until(`document.querySelectorAll('[data-row]').length === 3`);
  const names = await page.eval(`[...document.querySelectorAll('.job-name')].map(a => a.textContent)`);
  const focused = () => page.eval('document.activeElement.textContent');
  await page.key('j');
  assert.equal(await focused(), names[0]);
  await page.key('j');
  assert.equal(await focused(), names[1]);
  await page.key('x');
  await says(page, '1 selected');
  // An update of the page leaves the focus where it was.
  await sleep(2300);
  assert.equal(await focused(), names[1]);
  await page.key('Escape');
  await page.until(`!document.body.innerText.includes('1 selected')`);
  await page.key('k');
  assert.equal(await focused(), names[0]);
  await page.key('Enter');
  await says(page, 'Why it failed');
  await page.key('u');
  await page.until(`document.querySelectorAll('[data-row]').length === 3`);
  await page.key('u');
  await page.until(`document.querySelector('.verdict')`);
  await page.key('?');
  await says(page, 'Next or previous item');
  await page.key('Escape');
  await page.until(`!document.getElementById('dialog').open`);
});

// Every visible text against the first solid background behind it.
const CONTRAST = `(() => {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgba = c => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const light = ([r, g, b]) => { const f = v => ((v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  const bad = [];
  for (const e of document.querySelectorAll('body *')) {
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || !e.offsetParent || e.disabled || e.closest('.skip, svg, noscript')) continue;
    let b = e; while (b && rgba(getComputedStyle(b).backgroundColor)[3] < 255) b = b.parentElement;
    const [x, y] = [light(rgba(getComputedStyle(e).color)), light(rgba(getComputedStyle(b ?? document.documentElement).backgroundColor))];
    const ratio = (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
    if (ratio < 4.5) bad.push(e.textContent.slice(0, 30) + ' ' + ratio.toFixed(2));
  }
  return bad;
})()`;

check('WEB-11 text is readable in light and dark, and everything fits a phone', async open => {
  const long = 'x'.repeat(300);
  const q = await make('looks', [{ name: 'a', data: { long }, opts: { jobId: 'a' } }, { name: long, data: { n: 1, t: true }, opts: { jobId: long } }]);
  await finish('looks', 2, async () => { throw new Error(`No space left ${long}`); });
  await q.upsertJobScheduler('s', { every: 60_000 }, { name: 'ping' });
  await q.pause();
  const views = ['', '#/q/looks/failed', '#/q/looks/waiting', '#/q/looks/schedulers', '#/q/looks/job/a', `#/q/looks/job/${long}`];
  const modes = [{}, { dark: true }, { width: 360, height: 780 }, { width: 360, height: 780, dark: true }];
  const colors = new Set();
  await Promise.all(modes.map(async mode => {
    const page = await open(WRITE, '', mode);
    for (const view of views) {
      await go(page, view || '#/');
      await page.until(`!document.body.innerText.includes('Loading') && document.querySelector('.verdict, .title')`);
      if (view.includes('job/')) await says(page, 'Payload');
      const where = `${JSON.stringify(mode)} ${view.slice(0, 30)}`;
      assert.deepEqual(await page.eval(CONTRAST), [], where);
      const [wide, screen] = await page.eval('[document.documentElement.scrollWidth, innerWidth]');
      assert.ok(wide <= screen, `${where} is ${wide} wide on ${screen}`);
    }
    if (mode.width) {
      const low = await page.eval(`[...document.querySelectorAll('button')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).map(b => b.textContent)`);
      assert.deepEqual(low, []);
      // The tab of the page is in sight, although it does not fit beside the others.
      await go(page, '#/q/looks/failed');
      await page.until(`(() => { const b = document.querySelector('.tabs [aria-current]')?.getBoundingClientRect(); return b && b.left >= 0 && b.right <= innerWidth; })()`);
    }
    colors.add(await page.eval('getComputedStyle(document.documentElement).backgroundColor'));
  }));
  assert.equal(colors.size, 2);
});

check('WEB-01 a lost Redis is said, and the page recovers', async open => {
  const page = await open(OUTAGE, '');
  await says(page, 'There are no queues yet.');
  await outage.stop();
  await says(page, 'Redis did not answer.');
  outage.start();
  await page.until(`!document.getElementById('trouble').innerText`, 15000);
}, true);

// --- Setup ----------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), 'bloodmq-ui-'));
const children = new Set();
const start = (cmd, args, env) => {
  const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  children.add(child);
  child.log = '';
  child.stderr.on('data', d => { child.log += d; });
  child.ended = new Promise(r => child.on('exit', () => { children.delete(child); r(); }));
  return child;
};
const listening = port => new Promise(done => { const s = connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); done(true); }); s.on('error', () => done(false)); });
async function ready(port, child) {
  for (let i = 0; i < 100; i++) { if (await listening(port)) return; await sleep(50); }
  throw new Error(`Nothing listens on ${port}: ${child?.log}`);
}
const redis = port => start('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no', '--dir', dir]);
const outage = { start() { outage.child = redis(OUTAGE_REDIS); }, async stop() { outage.child.kill(); await outage.child.ended; } };

let browser;
let failed = 0;
try {
  for (const port of [REDIS, WRITE, READ, OUTAGE_REDIS, OUTAGE]) if (await listening(port)) throw new Error(`Port ${port} is in use`);
  const cliArgs = process.argv.slice(2);
  const binArg = cliArgs.find(a => a.startsWith('--bin='));
  const app = binArg ? binArg.slice('--bin='.length) : join(dir, 'dashboard');
  if (!existsSync(app)) execFileSync('blood', ['build', '--db', '.cache/main', 'bloodmq.dashboard.main', '-o', app], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  const store = redis(REDIS);
  outage.start();
  await Promise.all([ready(REDIS, store), ready(OUTAGE_REDIS, outage.child)]);
  const url = `redis://127.0.0.1:${REDIS}/0`;
  const apps = [
    [WRITE, start(app, [], { REDIS_URL: url, PORT: WRITE, ACCESS: 'write' })],
    [READ, start(app, [], { REDIS_URL: url, PORT: READ, ACCESS: 'read', BASE: '/admin/queues' })],
    [OUTAGE, start(app, [], { REDIS_URL: `redis://127.0.0.1:${OUTAGE_REDIS}/0`, PORT: OUTAGE, ACCESS: 'read' })],
  ];
  await Promise.all(apps.map(([port, child]) => ready(port, child)));
  browser = await launch();
  const wanted = cliArgs.filter(a => !a.startsWith('--bin='));
  const picked = checks.filter(c => !wanted.length || wanted.some(w => c.name.includes(w)));
  await Promise.all(picked.map(async c => {
    const pages = [];
    const open = async (port, hash, { path = '', ...options } = {}) => { const p = await browser.open(`http://127.0.0.1:${port}${path || '/'}${hash}`, options); pages.push(p); return p; };
    const began = Date.now();
    try {
      await c.run(open);
      // A page with a refused script or an uncaught error is not fine, even if it looks so.
      const problems = pages.flatMap(p => p.problems).filter(p => !/status of (404|503)/.test(p));
      assert.deepEqual(problems, []);
      console.log(`ok   ${c.name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
    } catch (e) { failed++; console.log(`FAIL ${c.name}\n${e.message}\n`); }
  }));
  console.log(`${picked.length - failed} of ${picked.length} browser checks passed`);
  if (!picked.length) failed = 1;
} catch (e) { failed = 1; console.log(e.message); } finally {
  await browser?.close();
  for (const c of children) c.kill();
  await Promise.all([...children].map(c => c.ended));
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
