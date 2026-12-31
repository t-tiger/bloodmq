// Takes the pictures of the dashboard in docs/images, and the social preview, from a running demo.
// Usage: node tools/screenshots.mjs   It needs ImageMagick, and ports 26395 and 8790.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const images = join(root, 'docs/images');
const [REDIS, WEB] = [26395, 8790];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const listening = port => new Promise(done => {
  const s = connect(port, '127.0.0.1');
  s.on('connect', () => { s.destroy(); done(true); });
  s.on('error', () => done(false));
});
const up = async port => { for (let i = 0; i < 200; i++) { if (await listening(port)) return; await sleep(50); } throw new Error(`nothing listens on ${port}`); };
for (const port of [REDIS, WEB]) if (await listening(port)) throw new Error(`port ${port} is in use`);

const dir = mkdtempSync(join(tmpdir(), 'bloodmq-shots-'));
const children = [];
const start = (cmd, args, env = {}) => { const p = spawn(cmd, args, { cwd: root, stdio: 'ignore', env: { ...process.env, ...env } }); children.push(p); return p; };
let browser, queue;
try {
  execFileSync('blood', ['build', '--db', '.cache/main', 'bloodmq.demo.main', '-o', join(dir, 'demo')], { cwd: root, stdio: 'inherit' });
  start('redis-server', ['--port', String(REDIS), '--bind', '127.0.0.1', '--save', '', '--dir', dir]);
  await up(REDIS);
  start(join(dir, 'demo'), [], { REDIS_URL: `redis://127.0.0.1:${REDIS}/0` });
  await up(WEB);
  const { Queue } = createRequire(join(root, 'interop/peer.mjs'))('bullmq');
  queue = new Queue('webhooks', { prefix: 'demo', connection: { host: '127.0.0.1', port: REDIS } });
  // The demo's deliveries fail about one time in three.
  await queue.addBulk(Array.from({ length: 60 }, (_, i) => ({ name: 'deliver', data: { order: 7000 + i, url: 'https://hooks.example.com/orders', token: 'secret' } })));

  browser = await launch();
  const at = `http://127.0.0.1:${WEB}/`;
  const save = async (page, name) => {
    const raw = join(dir, `${name}.png`);
    await page.eval(`(() => { const s = new CSSStyleSheet(); s.replaceSync('::-webkit-scrollbar { display: none }'); document.adoptedStyleSheets = [s]; })()`);
    await sleep(200);
    writeFileSync(raw, await page.shot());
    // The shadow on the social preview needs all of its colours.
    const colours = name === 'social-preview' ? [] : ['-colors', '192'];
    execFileSync('magick', [raw, '-strip', ...colours, '-define', 'png:compression-level=9', join(images, `${name}.png`)]);
  };
  const size = { width: 1200, height: 650, scale: 2 };
  const [light, dark, phone] = await Promise.all([browser.open(at, size), browser.open(at, { ...size, dark: true }), browser.open(at, { width: 390, height: 780, scale: 2 })]);
  // The charts on the overview begin when the page is opened.
  await sleep(35000);
  await Promise.all([save(light, 'dashboard-light'), save(dark, 'dashboard-dark'), save(phone, 'phone')]);

  const failed = (await queue.getFailed(0, 0))[0].id;
  const video = new Queue('video', { prefix: 'demo', connection: { host: '127.0.0.1', port: REDIS } });
  const parent = (await video.getJobs(['waiting-children', 'completed', 'active', 'wait'])).find(j => j.name === 'join-parts').id;
  await video.close();
  const views = [
    ['failed', '#/q/webhooks/failed', { width: 1200, height: 640 }],
    ['job', `#/q/webhooks/job/${failed}`, { width: 1200, height: 760 }],
    ['flow', `#/q/video/job/${parent}`, { width: 1200, height: 920 }],
    ['schedules', '#/q/mail/schedulers', { width: 1200, height: 420 }],
  ];
  for (const [name, hash, box] of views) {
    const page = await browser.open(at + hash, { ...box, scale: 2 });
    await sleep(1500);
    if (page.problems.length) throw new Error(`${name}: ${page.problems}`);
    await save(page, name);
  }

  const picture = f => `data:image/${f.endsWith('svg') ? 'svg+xml' : 'png'};base64,${readFileSync(join(images, f)).toString('base64')}`;
  const card = join(dir, 'card.html');
  writeFileSync(card, `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; width: 1280px; height: 640px; overflow: hidden; background: #eaeff4; color: #17232e; font: 600 42px/1.25 "Avenir Next", system-ui, sans-serif; position: relative; }
    .logo { position: absolute; left: 80px; top: 70px; height: 118px; }
    p { position: absolute; left: 80px; top: 222px; margin: 0; width: 1100px; letter-spacing: -.015em; }
    .shot { position: absolute; left: 80px; top: 330px; width: 1120px; border-radius: 12px; box-shadow: 0 16px 50px rgb(23 35 46 / .28); }
  </style><img class="logo" src="${picture('logo-light.svg')}"><p>A job queue for Blood, with a dashboard</p><img class="shot" src="${picture('dashboard-light.png')}">`);
  const page = await browser.open(`file://${card}`, { width: 1280, height: 640 });
  await sleep(500);
  await save(page, 'social-preview');
} finally {
  await queue?.close();
  await browser?.close();
  for (const p of children.reverse()) p.kill();
  await sleep(300);
  rmSync(dir, { recursive: true, force: true });
}
