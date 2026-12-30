// Drives a headless Chromium over its DevTools protocol, without a package.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

// CHROME names the browser. Otherwise the newest one that Playwright installed, or Google Chrome.
function find() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue;
    const dirs = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort((a, b) => b.split('-')[1] - a.split('-')[1]);
    for (const d of dirs) for (const sub of readdirSync(join(cache, d))) for (const file of ['chrome-headless-shell', 'headless_shell']) {
      const path = join(cache, d, sub, file);
      if (existsSync(path)) return path;
    }
  }
  return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
}

const KEYS = { Enter: [13, '\r'], Escape: [27], Tab: [9], ' ': [32, ' '] };

export async function launch() {
  const path = find();
  if (!path) throw new Error('No Chromium was found: set CHROME to its path');
  const dir = mkdtempSync(join(tmpdir(), 'bloodmq-browser-'));
  const child = spawn(path, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((done, fail) => {
    let text = '';
    child.stderr.on('data', d => { text += d; const m = /ws:\/\/\S+/.exec(text); if (m) done(m[0]); });
    child.on('exit', () => fail(new Error(`The browser did not start: ${text}`)));
    child.on('error', fail);
  });
  const socket = new WebSocket(url);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  let last = 0;
  const waiting = new Map();
  const pages = new Map();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.fail(new Error(m.error.message)); else w.done(m.result); } else pages.get(m.sessionId)?.(m);
  };
  // Something else can end the browser. Its answers then never come, so whoever waits for one is told.
  let gone = null;
  const over = () => {
    gone ??= new Error(`The browser has ended (${child.signalCode ?? child.exitCode ?? 'it closed the connection'})`);
    for (const w of waiting.values()) w.fail(gone);
    waiting.clear();
  };
  child.on('exit', over);
  socket.onclose = over;
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => { if (gone) return fail(gone); waiting.set(++last, { done, fail }); socket.send(JSON.stringify({ id: last, method, params, sessionId })); });

  async function open(address, { width = 1280, height = 860, dark = false, scale = 1 } = {}) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const problems = [];
    pages.set(sessionId, m => {
      if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
    });
    const s = (method, params) => send(method, params, sessionId);
    await Promise.all([s('Page.enable'), s('Runtime.enable'), s('Log.enable'), s('Emulation.setFocusEmulationEnabled', { enabled: true })]);
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 });
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await s('Page.navigate', { url: address });
    const page = {
      problems,
      async eval(code) {
        const r = await s('Runtime.evaluate', { expression: `(async () => (${code}))()`, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      // Waits until the expression is true, and returns its value.
      async until(code, ms = 8000) {
        const end = Date.now() + ms;
        for (;;) {
          const v = await page.eval(code).catch(e => { if (gone) throw e; return null; });
          if (v) return v;
          if (Date.now() > end) throw new Error(`Still waiting for ${code}\nThe page says: ${await page.eval('document.body.innerText.slice(0, 1500)')}`);
          await new Promise(r => setTimeout(r, 40));
        }
      },
      async key(key) {
        const [code, text = key.length === 1 ? key : undefined] = KEYS[key] ?? [key.toUpperCase().charCodeAt(0)];
        await s('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, text, windowsVirtualKeyCode: code });
        await s('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code });
      },
      // A real click at the middle of the element, which fails when something covers it.
      async click(find) {
        const box = await page.until(`(() => { const e = ${find}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); const x = b.x + b.width / 2, y = b.y + b.height / 2; const top = document.elementFromPoint(x, y); return top && (e.contains(top) || top.contains(e)) ? { x, y } : null; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 });
      },
      move: (x, y) => s('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
      async shot() { return Buffer.from((await s('Page.captureScreenshot', { format: 'png' })).data, 'base64'); },
      close: () => send('Target.closeTarget', { targetId }),
    };
    return page;
  }
  return { open, async close() { await send('Browser.close').catch(() => {}); socket.close(); await new Promise(r => (child.exitCode !== null || child.signalCode !== null ? r() : child.on('exit', r))); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } };
}
