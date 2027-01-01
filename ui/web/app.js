'use strict';
// Job data is untrusted. It is only ever set as text, never as HTML.

const $ = id => document.getElementById(id);
const STATES = ['waiting', 'prioritized', 'active', 'delayed', 'waiting-children', 'completed', 'failed'];
const WORDS = { waiting: 'Waiting', prioritized: 'Prioritized', active: 'Running', delayed: 'Delayed', 'waiting-children': 'Waiting for children', completed: 'Completed', failed: 'Failed' };
const EMPTY = {
  waiting: ['Nothing is waiting', 'New jobs appear here until a worker takes them.'],
  prioritized: ['Nothing is prioritized', 'Jobs that were added with a priority wait here.'],
  active: ['Nothing is running', 'Jobs appear here while a worker runs them.'],
  delayed: ['Nothing is delayed', 'Scheduled jobs and retries wait here until they are due.'],
  'waiting-children': ['No job is waiting for others', 'The parent jobs of flows wait here until their children finish.'],
  completed: ['No completed jobs are kept', 'Workers decide how many finished jobs stay here.'],
  failed: ['Nothing has failed', 'Jobs that used all their attempts appear here, and you can retry them.'],
};
const PAGE = 50;
const HISTORY_MS = 5 * 60e3;

// --- Elements -------------------------------------------------------------

function h(tag, props, ...kids) {
  const el = tag === 'svg' || tag === 'path' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) { el[k] = v; (el.handlers ??= new Set()).add(k); }
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}

// Makes `old` look like `next` and keeps the elements, so that focus, scrolling and open details stay.
function morph(old, next) {
  if (old.nodeType !== next.nodeType || old.nodeName !== next.nodeName || old.getAttribute?.('data-key') !== next.getAttribute?.('data-key')) { old.replaceWith(next); return; }
  if (old.nodeType === 3) { if (old.data !== next.data) old.data = next.data; return; }
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name) && !(name === 'open' && old.nodeName === 'DETAILS')) old.removeAttribute(name);
  for (const { name, value } of next.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  for (const k of old.handlers ?? []) if (!next.handlers?.has(k)) old[k] = null;
  for (const k of next.handlers ?? []) old[k] = next[k];
  old.handlers = next.handlers;
  if (old.type === 'checkbox') old.checked = next.hasAttribute('checked');
  fill(old, [...next.childNodes]);
}
function fill(parent, kids) {
  const keyed = new Map([...parent.childNodes].filter(n => n.dataset?.key).map(n => [n.dataset.key, n]));
  kids.forEach((kid, i) => {
    const same = kid.dataset?.key && keyed.get(kid.dataset.key);
    const at = parent.childNodes[i];
    if (same && same !== at) parent.insertBefore(same, at ?? null);
    const now = parent.childNodes[i];
    if (now) morph(now, kid); else parent.append(kid);
  });
  while (parent.childNodes.length > kids.length) parent.lastChild.remove();
}
const show = (id, ...kids) => fill($(id), kids.flat(9).filter(x => x != null && x !== false).map(k => (k instanceof Node ? k : document.createTextNode(k))));

// --- Words ----------------------------------------------------------------

const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const list = items => new Intl.ListFormat('en').formatToParts(items.map((_, i) => String(i))).map(p => (p.type === 'element' ? items[p.value] : p.value));
function span(ms) {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 >= 1 ? ` ${Math.floor(s % 60)} s` : ''}`;
  if (s < 86400) return `${Math.floor(s / 3600)} h${s % 3600 >= 60 ? ` ${Math.floor(s % 3600 / 60)} min` : ''}`;
  return `${Math.floor(s / 86400)} d${s % 86400 >= 3600 ? ` ${Math.floor(s % 86400 / 3600)} h` : ''}`;
}
const stamp = ms => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const near = ms => new Date(ms).toLocaleTimeString();
function ago(ms) {
  const d = clock() - ms;
  const s = Math.round(Math.abs(d) / 1000), long = s < 60 ? `${s} s` : span(s * 1000);
  const text = s < 2 ? 'just now' : d > 0 ? `${long} ago` : `in ${long}`;
  return h('time', { datetime: new Date(ms).toISOString(), title: stamp(ms) }, text);
}

// --- Server ---------------------------------------------------------------

let skew = 0; // The server's clock minus this one.
const clock = () => Date.now() + skew;
let write = false;
let queues = null;
const history = new Map();

let queuesAt = 0;
let inflight = null;

async function call(path, options) {
  let r;
  try { r = await fetch(`api/${path}`, { ...options, cache: 'no-store' }); } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw Object.assign(new Error('The server cannot be reached.'), { status: 0 });
  }
  let body = null;
  try { body = await r.json(); } catch { /* A proxy can answer with something else. */ }
  if (!r.ok || !body) throw Object.assign(new Error(body?.error ?? `The server answered with status ${r.status}.`), { status: r.status });
  return body;
}
const get = (path, query, signal) => call(`${path}?${new URLSearchParams(query)}`, signal ? { signal } : undefined);

async function loadQueues(signal) {
  const r = await call('queues', signal ? { signal } : undefined);
  skew = r.now - Date.now();
  write = r.write;
  queues = r.queues;
  queuesAt = Date.now();
  for (const q of queues) {
    const past = history.get(q.name) ?? [];
    past.push([r.now, backlog(q)]);
    while (past[0][0] < r.now - HISTORY_MS) past.shift();
    history.set(q.name, past);
  }
}
const backlog = q => q.counts.waiting + q.counts.prioritized;

async function act(queue, action, ids, said) {
  try {
    const r = await call('act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ queue, action, ids: ids ?? [] }) });
    const reasons = [...new Set(r.failures.map(f => f.error))];
    if (r.failures.length) toast(`${r.done ? `${said(r.done)} ` : ''}${plural(r.failures.length, 'job')} could not be changed. ${reasons.join(' ')}`, true);
    else toast(said(r.done));
    picked.clear();
    queuesAt = 0;
  } catch (e) { toast(e.message, true); }
  refresh();
}

let toastTimer;
function toast(text, stays) {
  show('toast', text);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => show('toast'), stays ? 9000 : 4000);
}

function ask(title, text, button, go) {
  const d = $('dialog');
  show('dialog', h('h2', { id: 'dialog-title' }, title), h('p', {}, text), h('div', { class: 'acts' },
    h('button', { type: 'button', autofocus: true, onclick: () => d.close() }, 'Cancel'),
    h('button', { type: 'button', class: 'main risky', onclick: () => { d.close(); go(); } }, button)));
  d.showModal();
}

function help() {
  const d = $('dialog');
  const row = (keys, text) => [h('dt', {}, keys.map(k => [h('kbd', {}, k), ' '])), h('dd', {}, text)];
  show('dialog', h('h2', { id: 'dialog-title' }, 'Keyboard'), h('dl', {},
    row(['j', 'k'], 'Next or previous item'), row(['Enter'], 'Open the item'), row(['x'], 'Select the job'),
    row(['/'], 'Find'), row(['u'], 'Go up'), row(['Esc'], 'Clear the selection')),
  h('div', { class: 'acts' }, h('button', { type: 'button', class: 'main', autofocus: true, onclick: () => d.close() }, 'Close')));
  d.showModal();
}

// --- Where we are ---------------------------------------------------------

const enc = encodeURIComponent;
const queueLink = (name, state) => `#/q/${enc(name)}${state ? `/${state}` : ''}`;
const jobLink = (name, id) => `#/q/${enc(name)}/job/${enc(id)}`;
function place() {
  // "#/q/NAME/STATE" or "#/q/NAME/job/ID", with each part encoded.
  const [, , q, state, id] = location.hash.split('/').map(part => { try { return decodeURIComponent(part); } catch { return part; } });
  if (!q) return { page: 'queues' };
  if (state === 'job') return { page: 'job', queue: q, id };
  if (state === 'schedulers') return { page: 'schedulers', queue: q };
  return { page: 'jobs', queue: q, state: STATES.includes(state) ? state : null };
}
let at = place();
let data = null;
let text = '';
let offset = 0;
const picked = new Set();

function trail(...links) {
  const last = links.pop();
  show('top', h('nav', { 'aria-label': 'Breadcrumb' }, links.map(([t, href]) => h('a', { href }, t)), last && h('span', {}, last)),
    h('button', { type: 'button', class: 'plain', id: 'keys', onclick: help }, 'Keyboard'));
  document.title = [last, ...links.map(l => l[0]).reverse()].filter(Boolean).join(' – ') || 'Queues';
}

// --- Overview -------------------------------------------------------------

// Whether the backlog grew or shrank over the time that this page has watched it.
function trend(name) {
  const p = history.get(name) ?? [];
  if (p.length < 5) return null;
  const third = Math.max(1, Math.floor(p.length / 3));
  const mean = a => a.reduce((s, x) => s + x[1], 0) / a.length;
  const [then, now] = [mean(p.slice(0, third)), mean(p.slice(-third))];
  if (Math.abs(now - then) < Math.max(2, then * .1)) return now ? 'steady' : null;
  return now > then ? 'growing' : 'shrinking';
}

function verdict() {
  const link = (q, state) => h('a', { href: queueLink(q.name, state) }, q.name);
  const failed = queues.filter(q => q.counts.failed);
  const slow = queues.filter(q => !q.paused && trend(q.name) === 'growing');
  const held = queues.filter(q => q.paused && backlog(q));
  const some = (qs, state) => (qs.length > 3 ? [`${qs.length} queues`] : list(qs.map(q => link(q, state))));
  const broken = queues.filter(q => !q.readable);
  const parts = [];
  if (broken.length) parts.push(['failing', some(broken), ' cannot be read, because Redis holds something else under its keys.']);
  if (failed.length) parts.push(['failing', plural(failed.reduce((n, q) => n + q.counts.failed, 0), 'job'), ' failed in ', some(failed, 'failed'), '.']);
  if (slow.length) parts.push([null, some(slow, 'waiting'), slow.length === 1 ? ' is falling behind.' : ' are falling behind.']);
  if (held.length) parts.push([null, some(held, 'waiting'), held.length === 1 ? ' is paused with jobs waiting.' : ' are paused with jobs waiting.']);
  if (!parts.length) {
    const running = queues.reduce((n, q) => n + q.counts.active, 0);
    parts.push([null, running ? `All is well. ${plural(running, 'job is', 'jobs are')} running.` : 'All is well. Nothing is running.']);
  }
  return h('h1', { class: 'verdict' }, parts.map(([name, ...words]) => h('span', { class: name }, words)));
}

function spark(q) {
  const p = history.get(q.name);
  const end = p.at(-1)[0], start = Math.min(p[0][0], end - 20e3), top = Math.max(4, ...p.map(x => x[1]));
  const x = t => (t - start) / (end - start) * 100, y = n => 38 - n / top * 34;
  const line = p.map(([t, n], i) => `${i ? 'L' : 'M'}${x(t).toFixed(2)} ${y(n).toFixed(2)}`).join('');
  const point = e => {
    const box = e.currentTarget.getBoundingClientRect(), t = start + (e.clientX - box.left) / box.width * (end - start);
    const near1 = p.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a));
    const el = e.currentTarget;
    el.querySelectorAll('output, i').forEach(n => n.remove());
    const left = `${x(near1[0])}%`;
    const mark = h('i'), tip = h('output', {}, `${near1[1].toLocaleString()} waiting at ${near(near1[0] - skew)}`);
    mark.style.left = tip.style.left = left;
    el.append(mark, tip);
  };
  return h('div', { class: 'spark', role: 'img', 'aria-label': `Backlog of ${q.name} over the last ${span(end - p[0][0])}: from ${p[0][1]} to ${p.at(-1)[1]}`, onpointermove: point, onpointerleave: e => e.currentTarget.querySelectorAll('output, i').forEach(n => n.remove()) },
    h('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      h('path', { class: 'base', d: 'M0 38H100' }), h('path', { class: 'wash', d: `${line}L100 38L${x(p[0][0]).toFixed(2)} 38Z` }), h('path', { d: line })));
}

function queuesPage() {
  trail('Queues');
  if (!queues.length) return [h('h1', { class: 'verdict' }, 'There are no queues yet.'), h('p', { class: 'quiet' }, 'A queue appears here when its first job is added.')];
  const wanted = text.toLowerCase();
  const seen = queues.filter(q => q.name.toLowerCase().includes(wanted));
  const num = (q, state, bad) => {
    const n = q.counts[state];
    return h('div', { class: `num${n ? bad ? ' bad' : '' : ' none'}` }, h('span', { class: 'word' }, WORDS[state]), n ? h('a', { href: queueLink(q.name, state) }, n.toLocaleString()) : '0');
  };
  return [
    verdict(),
    queues.length > 8 && h('div', { class: 'tools' }, h('input', { type: 'search', 'aria-label': 'Find a queue', placeholder: 'Find a queue', oninput: e => { text = e.target.value; render(); } })),
    h('div', { class: 'queue-head', 'aria-hidden': 'true' }, h('span', {}, 'Queue'), h('span', {}, 'Waiting, since you opened this page'), ...['active', 'delayed', 'failed', 'completed'].map(s => h('span', { class: 'num' }, WORDS[s]))),
    h('ul', { class: 'queues' }, seen.map(q => h('li', { 'data-key': q.name }, h('div', { class: 'queue', 'data-row': true },
      h('div', {}, h('a', { class: 'queue-name', href: queueLink(q.name) }, q.name), q.paused && [' ', h('span', { class: 'tag paused' }, 'Paused')], !q.readable && [' ', h('span', { class: 'tag failed' }, 'Cannot be read')]),
      h('div', { class: 'backlog' }, h('div', {}, h('b', {}, backlog(q).toLocaleString()), h('small', {}, trend(q.name) ?? 'waiting')), spark(q)),
      num(q, 'active'), num(q, 'delayed'), num(q, 'failed', true), num(q, 'completed'))))),
    !seen.length && h('p', { class: 'quiet' }, `No queue is called “${text}”.`),
  ];
}

// --- One queue ------------------------------------------------------------

const PICKS = { failed: ['retry', 'remove'], delayed: ['promote', 'remove'], waiting: ['remove'], prioritized: ['remove'], completed: ['remove'], 'waiting-children': ['remove'], active: [] };
const did = { retry: n => `${plural(n, 'job')} will run again.`, promote: n => `${plural(n, 'job')} will run now.`, remove: n => `Removed ${plural(n, 'job')}.` };
const verb = { retry: 'Retry', promote: 'Run now', remove: 'Remove' };

function start(action, queue, ids) {
  const go = () => act(queue, action, ids, did[action]);
  if (action !== 'remove') return go();
  return ask(`Remove ${plural(ids.length, 'job')}?`, 'This deletes the payload, the result and any children. It cannot be undone.', `Remove ${plural(ids.length, 'job')}`, go);
}

function queueTop(q) {
  trail(['Queues', '#/'], q.name);
  const here = at.page === 'schedulers' ? 'schedulers' : at.state;
  return [
    h('div', { class: 'title' }, h('h1', {}, q.name, q.paused && [' ', h('span', { class: 'tag paused' }, 'Paused')]),
      write && h('div', { class: 'acts' }, q.paused
        ? h('button', { type: 'button', class: 'main', onclick: () => act(q.name, 'resume', [], () => `${q.name} is running again.`) }, 'Resume queue')
        : h('button', { type: 'button', onclick: () => act(q.name, 'pause', [], () => `${q.name} is paused. Running jobs will finish.`) }, 'Pause queue'))),
    h('nav', { class: 'tabs', 'aria-label': 'Job states' },
      STATES.map(s => h('a', { href: queueLink(q.name, s), 'aria-current': here === s && 'page' }, WORDS[s], q.counts[s] ? h('b', { class: s === 'failed' && 'bad' }, q.counts[s].toLocaleString()) : null)),
      h('a', { href: queueLink(q.name, 'schedulers'), 'aria-current': here === 'schedulers' && 'page' }, 'Schedulers')),
  ];
}

const gone = name => [h('h1', {}, 'This queue is gone'), h('p', { class: 'quiet' }, `There is no queue called “${name}”. `, h('a', { href: '#/' }, 'See all queues'), '.')];

function when(j) {
  if (j.state === 'active') return [ago(j.started), h('small', {}, 'started')];
  if (j.state === 'delayed') return [ago(j.due), h('small', {}, 'runs')];
  if (j.finished) return [ago(j.finished), h('small', {}, `took ${span(j.finished - (j.started ?? j.finished))}`)];
  return [ago(j.added), h('small', {}, 'added')];
}

function jobRow(q, j, actions) {
  const tries = j.attempts > 1 && (j.attemptsMade || j.state === 'active') ? `${j.attemptsMade} of ${j.attempts} attempts used` : null;
  const toggle = e => { e.target.checked ? picked.add(j.id) : picked.delete(j.id); render(); };
  return h('li', { 'data-key': j.id }, h('div', { class: `job${actions.length ? '' : ' fixed'}`, 'data-row': true, 'data-picked': picked.has(j.id) },
    actions.length > 0 && h('label', { class: 'pick' }, h('input', { type: 'checkbox', 'aria-label': `Select ${j.name} ${j.id}`, checked: picked.has(j.id), onchange: toggle })),
    h('div', { class: 'who' }, h('a', { class: 'job-name', href: jobLink(q.name, j.id) }, j.name || '(no name)'), h('span', { class: 'id' }, j.id), j.state !== at.state && h('span', { class: `tag ${j.state}` }, WORDS[j.state])),
    h('div', { class: 'what' }, j.reason != null && j.state !== 'completed' && h('span', { class: 'reason' }, j.reason || '(no reason given)'), h('span', { class: 'snippet' }, j.snippet), tries && h('span', { class: 'quiet' }, tries)),
    h('div', { class: 'when' }, when(j))));
}

function jobsPage() {
  const q = queues.find(x => x.name === at.queue);
  if (!q) return gone(at.queue);
  const actions = write ? PICKS[at.state] : [];
  const jobs = data?.jobs ?? [];
  const all = jobs.length > 0 && jobs.every(j => picked.has(j.id));
  const out = [
    ...queueTop(q),
    h('div', { class: 'tools' },
      actions.length > 0 && jobs.length > 0 && h('label', { class: 'pick' }, h('input', { type: 'checkbox', 'aria-label': 'Select all jobs on this page', checked: all, onchange: () => { jobs.forEach(j => (all ? picked.delete(j.id) : picked.add(j.id))); render(); } })),
      h('input', { type: 'search', id: 'find', 'aria-label': 'Find jobs by id, name or payload', placeholder: 'Find by id, name or payload', oninput: e => find(e.target.value) }),
      write && at.state === 'failed' && q.counts.failed > 0 && h('button', { type: 'button', onclick: () => act(q.name, 'retry-failed', [], () => 'All failed jobs will run again.') }, 'Retry all failed'),
      write && at.state === 'delayed' && q.counts.delayed > 0 && h('button', { type: 'button', onclick: () => ask('Run all delayed jobs now?', `${plural(q.counts.delayed, 'job')} will stop waiting for the time that was set, retries included.`, 'Run all now', () => act(q.name, 'promote-delayed', [], () => 'All delayed jobs will run now.')) }, 'Run all now')),
  ];
  if (!data) out.push(h('p', { class: 'quiet' }, 'Loading jobs…'));
  else if (!jobs.length && text) out.push(h('div', { class: 'empty' }, h('h2', {}, `No match for “${text}”`), h('p', {}, data.complete ? `None of the ${WORDS[at.state].toLowerCase()} jobs has it in its id, name, payload or failure.` : `The first ${data.scanned.toLocaleString()} jobs do not have it. Search for the exact job id to look further.`)));
  else if (!jobs.length) out.push(h('div', { class: 'empty' }, h('h2', {}, EMPTY[at.state][0]), h('p', {}, EMPTY[at.state][1])));
  else {
    out.push(h('ul', { class: 'jobs' }, jobs.map(j => jobRow(q, j, actions))));
    if (text) out.push(h('p', { class: 'pager' }, `${plural(jobs.length, 'match', 'matches')} in ${data.complete ? 'all' : 'the first'} ${plural(data.scanned, 'job')}`));
    else out.push(h('div', { class: 'pager' }, h('span', {}, `${(offset + 1).toLocaleString()} to ${(offset + jobs.length).toLocaleString()} of ${data.total.toLocaleString()}`),
      h('button', { type: 'button', disabled: offset === 0, onclick: () => turn(-PAGE) }, 'Previous'), h('button', { type: 'button', disabled: offset + jobs.length >= data.total, onclick: () => turn(PAGE) }, 'Next')));
  }
  return out;
}

function selectionBar() {
  if (at.page !== 'jobs' || !picked.size || !write) return [];
  return [h('b', {}, `${picked.size.toLocaleString()} selected`),
    ...PICKS[at.state].map((a, i) => h('button', { type: 'button', class: a === 'remove' ? 'risky' : i === 0 && 'main', onclick: () => start(a, at.queue, [...picked]) }, verb[a])),
    h('button', { type: 'button', class: 'plain', onclick: () => { picked.clear(); render(); } }, 'Clear')];
}

let findTimer;
function find(value) {
  text = value;
  offset = 0;
  picked.clear();
  clearTimeout(findTimer);
  findTimer = setTimeout(refresh, 250);
}
function turn(by) { offset = Math.max(0, offset + by); picked.clear(); refresh(); scrollTo(0, 0); }

// --- Schedulers -----------------------------------------------------------

function schedulersPage() {
  const q = queues.find(x => x.name === at.queue);
  if (!q) return gone(at.queue);
  const out = queueTop(q);
  const rows = data?.schedules;
  if (!rows) return [...out, h('p', { class: 'quiet' }, 'Loading schedulers…')];
  if (!rows.length) return [...out, h('div', { class: 'empty' }, h('h2', {}, 'No schedulers'), h('p', {}, 'A scheduler adds a job at a fixed interval or at the times of a cron pattern. Your program creates it.'))];
  return [...out, h('ul', { class: 'jobs' }, rows.map(s => h('li', { 'data-key': s.id }, h('div', { class: 'schedule', 'data-row': true },
    h('div', {}, h('b', {}, s.id), h('small', {}, `adds ${s.name}`)),
    h('div', {}, s.pattern ? [h('code', {}, s.pattern), h('small', {}, s.zone)] : `every ${span(s.every)}`),
    h('div', {}, ago(s.next), h('small', {}, `${plural(s.runs, 'run')} added${s.limit ? ` of ${s.limit.toLocaleString()}` : ''}`)),
    h('div', {}, write && h('button', { type: 'button', class: 'risky', onclick: () => ask(`Remove the scheduler ${s.id}?`, 'Its waiting run is removed too. A program that sets it up at start will create it again.', 'Remove scheduler', () => act(q.name, 'remove-schedule', [s.id], () => `Removed ${s.id}.`)) }, 'Remove'))))))];
}

// --- One job --------------------------------------------------------------

function json(value) {
  const out = [];
  const src = JSON.stringify(value, null, 2) ?? 'null';
  let last = 0;
  for (const m of src.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g)) {
    out.push(src.slice(last, m.index), h('span', { class: m[2] ? 'k' : m[1] ? 's' : 'n' }, m[1] ?? m[0]), m[2] ?? '');
    last = m.index + m[0].length;
  }
  return h('pre', { tabindex: 0 }, out, src.slice(last));
}
const copy = value => h('button', { type: 'button', class: 'plain', onclick: () => navigator.clipboard.writeText(JSON.stringify(value, null, 2)).then(() => toast('Copied.'), () => toast('The browser did not allow copying.')) }, 'Copy');
const block = (title, value) => h('section', {}, h('div', { class: 'head2' }, h('h2', {}, title), copy(value)), json(value));

function steps(j) {
  const s = [h('li', {}, h('b', {}, 'Added '), ago(j.added))];
  if (j.state === 'delayed') s.push(h('li', { class: 'now' }, h('b', {}, 'Runs '), ago(j.due)));
  if (j.started) s.push(h('li', { class: j.state === 'active' && 'now' }, h('b', {}, j.starts > 1 ? 'Last started ' : 'Started '), ago(j.started), j.starts <= 1 && h('small', {}, `after waiting ${span(j.started - j.added)}`)));
  if (j.finished) s.push(h('li', { class: j.state }, h('b', {}, `${WORDS[j.state]} `), ago(j.finished), j.started && h('small', {}, `after running ${span(j.finished - j.started)}`)));
  else if (['waiting', 'prioritized', 'waiting-children'].includes(j.state)) s.push(h('li', { class: 'now' }, h('b', {}, WORDS[j.state])));
  return h('ol', { class: 'steps' }, s);
}

function tree(n) {
  if (!n.shown) return h('li', { 'data-key': `${n.prefix}:${n.queue}:${n.id}` }, h('span', { class: 'quiet' }, `A job in ${n.queue}, which this dashboard does not show`));
  const mine = n.id === at.id && n.queue === at.queue;
  return h('li', { 'data-key': `${n.prefix}:${n.queue}:${n.id}` }, h('a', { href: jobLink(n.queue, n.id), 'aria-current': mine && 'true' }, n.name ?? n.id), ' ', h('span', { class: `tag ${n.state ?? ''}` }, n.state ? WORDS[n.state] : 'Removed'),
    n.queue !== at.queue && h('span', { class: 'quiet' }, ` in ${n.queue}`),
    n.children.length > 0 && h('ul', {}, n.children.map(tree)), n.more > 0 && h('p', { class: 'quiet' }, `and ${plural(n.more, 'more job')}`));
}

function jobPage() {
  const j = data?.job;
  trail(['Queues', '#/'], [at.queue, queueLink(at.queue, j?.state)], at.id);
  if (data?.gone) return [h('h1', {}, 'This job is gone'), h('p', { class: 'quiet' }, 'It finished and was not kept, or someone removed it. ', h('a', { href: queueLink(at.queue) }, `See the jobs of ${at.queue}`), '.')];
  if (!j) return [h('p', { class: 'quiet' }, 'Loading the job…')];
  const actions = write ? { failed: ['retry', 'remove'], delayed: ['promote', 'remove'], active: [] }[j.state] ?? ['remove'] : [];
  const fact = (name, value) => value != null && value !== '' && [h('dt', {}, name), h('dd', {}, value)];
  return [
    h('div', { class: 'title' }, h('h1', {}, j.name || '(no name)', ' ', h('span', { class: `tag ${j.state}` }, WORDS[j.state])),
      h('div', { class: 'acts' }, actions.map((a, i) => h('button', { type: 'button', class: a === 'remove' ? 'risky' : i === 0 && 'main', onclick: () => start(a, at.queue, [j.id]) }, verb[a])))),
    h('div', { class: 'job-page' },
      h('div', {},
        j.fullReason != null && j.state !== 'completed' && h('section', { class: 'failure' }, h('h2', {}, j.state === 'failed' ? 'Why it failed' : 'Why the last attempt failed'), h('p', {}, j.fullReason || '(no reason given)'),
          j.traces.length > 1 || (j.traces[0] && j.traces[0] !== j.fullReason) ? h('details', {}, h('summary', {}, plural(j.traces.length, 'attempt')), h('ol', {}, j.traces.map(t => h('li', {}, h('pre', {}, t))))) : null),
        block('Payload', j.data),
        j.state === 'completed' && j.result != null && block('Result', j.result),
        j.progress != null && block('Progress', j.progress),
        data.flow && h('section', {}, h('h2', {}, 'Flow'), h('ul', { class: 'tree' }, tree(data.flow))),
        h('details', {}, h('summary', {}, 'Options'), json(j.options))),
      h('aside', {}, h('section', {}, h('h2', {}, 'Timeline'), steps(j)),
        h('section', {}, h('h2', {}, 'Details'), h('dl', {},
          fact('Id', h('span', { class: 'id' }, j.id)), fact('Attempts', `${j.attemptsMade} of ${j.attempts}`), fact('Priority', j.priority || null), fact('Worker', j.worker),
          fact('Lost workers', j.stalled || null), fact('Scheduler', j.scheduler && h('a', { href: queueLink(at.queue, 'schedulers') }, j.scheduler)))))),
  ];
}

// --- Loop -----------------------------------------------------------------

let tabShown;
const PAGES = { queues: queuesPage, jobs: jobsPage, schedulers: schedulersPage, job: jobPage };
function render() {
  if (!queues) return;
  show('main', PAGES[at.page]());
  show('bar', selectionBar());
  // On a narrow screen the current tab can be out of sight. Bring it in once, not on every update.
  if (tabShown !== location.hash) {
    const tab = document.querySelector('.tabs [aria-current]');
    if (tab) { tab.parentNode.scrollLeft = tab.offsetLeft - tab.parentNode.offsetLeft - 16; tabShown = location.hash; }
  }
}

const TERMINAL = new Set(['completed', 'failed']);
function flowTerminal(n) {
  if (!n) return true;
  if (n.shown && n.state && !TERMINAL.has(n.state)) return false;
  return (n.children ?? []).every(flowTerminal);
}

let turnNo = 0;
let timer;
let last = 0;
async function refresh() {
  clearTimeout(timer);
  inflight?.abort();
  const ctrl = new AbortController();
  inflight = ctrl;
  const { signal } = ctrl;
  const mine = ++turnNo;
  let every = 2000;
  try {
    const here = at;
    // Skip polling the full overview every 2 s while inspecting a single job; refresh it every 10 s instead.
    const needQueues = here.page !== 'job' || !queues || Date.now() - queuesAt >= 10000;
    const first = needQueues ? loadQueues(signal) : Promise.resolve();
    let next = null;
    if (here.page === 'jobs') {
      if (!here.state) {
        await first;
        const c = queues.find(q => q.name === here.queue)?.counts ?? {};
        here.state = ['failed', 'active', 'waiting', 'prioritized', 'delayed', 'waiting-children', 'completed'].find(s => c[s]) ?? 'waiting';
      }
      next = await get('jobs', { queue: here.queue, state: here.state, ...(text ? { text } : { offset, limit: PAGE }) }, signal);
      if (text) every = 15000;
    } else if (here.page === 'schedulers') next = await get('schedules', { queue: here.queue }, signal);
    else if (here.page === 'job') {
      try {
        const job = await get('job', { queue: here.queue, id: here.id }, signal);
        next = { job, flow: job.parent || job.hasChildren ? await get('flow', { queue: here.queue, id: here.id }, signal) : null };
        if (TERMINAL.has(job.state) && flowTerminal(next.flow)) every = 10000;
      } catch (e) { if (e?.name === 'AbortError' || e.status !== 404) throw e; next = { gone: true }; }
    }
    await first;
    if (mine !== turnNo) return;
    data = next;
    last = Date.now();
    if (at.page === 'jobs' && !text && offset > 0 && !data.jobs.length) { offset = 0; return refresh(); }
    show('trouble');
    render();
  } catch (e) {
    if (e?.name === 'AbortError' || mine !== turnNo) return;
    every = 5000;
    show('trouble', `${e.message} ${e.status === 403 ? '' : last ? `This is how things were at ${near(last)}. Trying again.` : 'Trying again.'}`);
    if (!queues) show('main');
  }
  if (!document.hidden) timer = setTimeout(refresh, every);
}

function go() {
  const before = at;
  at = place();
  data = null;
  offset = 0;
  text = '';
  picked.clear();
  document.querySelectorAll('input[type=search]').forEach(i => { i.value = ''; });
  render();
  refresh();
  scrollTo(0, 0);
  // Say the new page to screen readers, but keep the focus on a tab that was just used.
  if (before.page !== at.page || before.queue !== at.queue) $('main').focus();
}
addEventListener('hashchange', () => { if (location.hash !== '#main') go(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || $('dialog').open) return;
  const typing = e.target.matches?.('input[type=search]');
  if (e.key === 'Escape') { if (typing) e.target.blur(); else if (picked.size) { picked.clear(); render(); } return; }
  if (typing) return;
  const rows = [...document.querySelectorAll('[data-row]')];
  const row = document.activeElement.closest?.('[data-row]');
  const i = rows.indexOf(row);
  if (e.key === 'j' || e.key === 'k') {
    const next = rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'j' ? 1 : -1)))];
    (next?.querySelector('a') ?? next?.querySelector('button'))?.focus();
  } else if (e.key === 'x') row?.querySelector('input[type=checkbox]')?.click();
  else if (e.key === '/') document.querySelector('input[type=search]')?.focus();
  else if (e.key === 'u') { if (at.page !== 'queues') location.hash = at.page === 'job' ? queueLink(at.queue, data?.job?.state) : '#/'; }
  else if (e.key === '?') help();
  else return;
  e.preventDefault();
});

refresh();
