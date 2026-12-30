// Draws the logo and the diagrams in docs/images, each for light and for dark pages.
// Usage: node tools/gen-images.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../docs/images');
// The colours of the dashboard.
const themes = {
  light: { ink: '#17232e', soft: '#51606e', rule: '#b9c6d2', sheet: '#ffffff', wash: '#eef3f7', blue: '#1d5fa8', red: '#b4371f', green: '#23704f' },
  dark: { ink: '#e3ebf2', soft: '#9fb0bf', rule: '#40525f', sheet: '#17232e', wash: '#1f2d39', blue: '#6aa5e6', red: '#e5735c', green: '#5db68e' },
};
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg = (w, h, label, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">\n${body}\n</svg>\n`;

// The letters are circles and stems of one width, and the two o's are blood cells in a row.
export function wordmark(c) {
  const r = 22, y = 58, s = 11;
  const ring = x => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
  const cell = x => `<circle cx="${x}" cy="${y}" r="${r + s / 2}" fill="${c.red}"/><circle cx="${x}" cy="${y}" r="9.5" fill="#000" fill-opacity=".2"/>`;
  const line = (x, from, to) => `<path d="M${x} ${from}V${to}"/>`;
  const arch = (from, to) => `<path d="M${from} ${y + r + s / 2}V${y - 6}a${(to - from) / 2} ${(to - from) / 2 - 1} 0 0 1 ${to - from} 0V${y + r + s / 2}"/>`;
  return `<g fill="none" stroke="${c.ink}" stroke-width="${s}">
${line(16, 4, y)}${ring(38)}
${line(82, 4, y + r + s / 2)}
${ring(240)}${line(262, 4, y)}
${line(284, y - r - s / 2, y + r + s / 2)}${arch(284, 315)}${arch(315, 346)}
${ring(390)}${line(412, y, 112)}
</g>
${cell(122)}${cell(181)}`;
}

function architecture(c) {
  const font = 'font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Helvetica, Arial, sans-serif"';
  const box = (x, y, w, h, title, lines, edge = c.rule) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${c.sheet}" stroke="${edge}" stroke-width="1.5"/>
<text x="${x + 18}" y="${y + 31}" fill="${c.ink}" font-size="17" font-weight="600">${esc(title)}</text>
${lines.map((l, i) => `<text x="${x + 18}" y="${y + 56 + i * 21}" fill="${c.soft}" font-size="14.5">${esc(l)}</text>`).join('\n')}`;
  const arrow = (d, label, x, y, anchor = 'middle') => `<path d="${d}" fill="none" stroke="${c.blue}" stroke-width="2" marker-end="url(#tip)"/>${label ? `<text x="${x}" y="${y}" fill="${c.soft}" font-size="14" text-anchor="${anchor}">${esc(label)}</text>` : ''}`;
  return svg(900, 430, 'Programs add jobs to Redis, and workers in Blood or BullMQ run them. The dashboard reads the same keys.', `<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${c.blue}"/></marker></defs>
<g ${font}>
${box(10, 30, 230, 104, 'Your program', ['Queue.add', 'or an outbox in SQL'])}
${box(10, 180, 230, 104, 'A BullMQ producer', ['Node.js, or another language', 'with the BullMQ v6 format'])}
${box(345, 87, 210, 142, 'Redis or Valkey', ['Waiting', 'Delayed', 'Active', 'Completed and failed'], c.red)}
${box(660, 30, 230, 104, 'A bloodmq worker', ['Queue.work', 'runs your Handler'])}
${box(660, 180, 230, 104, 'A BullMQ worker', ['shares the queue,', 'and can take any job'])}
${box(335, 325, 230, 82, 'Dashboard', ['bloodmq.ui, in your program'])}
${arrow('M240 82H292V127H343', 'add', 291, 72)}
${arrow('M240 232H292V187H343', 'add', 291, 252)}
${arrow('M555 127H607V82H658', 'run', 606, 72)}
${arrow('M555 187H607V232H658', 'run', 606, 252)}
${arrow('M450 325V231', 'read and act', 462, 284, 'start')}
</g>`);
}

function lifecycle(c) {
  const font = 'font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Helvetica, Arial, sans-serif"';
  const state = (x, y, name, edge = c.rule, w = 130) => `<rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="${c.sheet}" stroke="${edge}" stroke-width="1.5"/><text x="${x + w / 2}" y="${y + 29}" fill="${c.ink}" font-size="16" font-weight="600" text-anchor="middle">${name}</text>`;
  const go = (d, label, x, y, anchor = 'middle') => `<path d="${d}" fill="none" stroke="${c.soft}" stroke-width="1.75" marker-end="url(#tip)"/><text x="${x}" y="${y}" fill="${c.soft}" font-size="14" text-anchor="${anchor}">${esc(label)}</text>`;
  return svg(900, 330, 'A job waits, becomes active, and completes, fails or is delayed until its next attempt.', `<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${c.soft}"/></marker></defs>
<g ${font}>
${state(230, 60, 'Waiting', c.blue)}${state(490, 60, 'Active', c.blue)}
${state(750, 20, 'Completed', c.green)}${state(750, 110, 'Failed', c.red)}
${state(360, 225, 'Delayed')}${state(10, 225, 'Waiting for children', c.rule, 190)}
${go('M20 83H227', 'add', 118, 73)}
${go('M360 83H487', 'a worker takes it', 424, 73)}
${go('M620 75C680 72 690 43 747 43', 'Complete', 676, 36)}
${go('M620 91C680 94 690 133 747 133', 'no attempts left', 672, 146)}
${go('M575 107C575 200 545 248 493 248', 'Fail with attempts left, or Delay', 584, 214, 'start')}
${go('M400 225C400 170 320 170 305 109', 'its time has come', 398, 172, 'start')}
${go('M105 225C105 150 190 95 228 90', 'its children', 150, 172, 'start')}
${`<text x="150" y="190" fill="${c.soft}" font-size="14">have finished</text>`}
${go('M815 156V300H285V109', 'Queue.retry', 690, 290)}
</g>`);
}

const files = {};
for (const [name, c] of Object.entries(themes)) {
  files[`logo-${name}.svg`] = svg(420, 118, 'bloodmq', wordmark(c));
  files[`architecture-${name}.svg`] = architecture(c);
  files[`lifecycle-${name}.svg`] = lifecycle(c);
}
let stale = false;
for (const [name, text] of Object.entries(files)) {
  const path = join(dir, name);
  if (process.argv.includes('--check')) {
    let old = '';
    try { old = readFileSync(path, 'utf8'); } catch {}
    if (old !== text) { console.error(`${path} is out of date`); stale = true; }
  } else writeFileSync(path, text);
}
if (stale) process.exitCode = 1;
