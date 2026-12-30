// Compares the requirement tables with the tests, by requirement id.
// Usage: node tools/trace.mjs [--check]
// With --check it fails when a requirement marked "done" has no test, or a test names no requirement.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const spec = readFileSync(join(root, 'docs/spec/requirements.md'), 'utf8');
const wanted = new Map([...spec.matchAll(/^\| ([A-Z]{3}-\d\d) \|.*\| (\w+) \|$/gm)].map(m => [m[1], { status: m[2], tests: [] }]));
const unknown = [];
const see = (id, name) => (wanted.has(id) ? wanted.get(id).tests.push(name) : unknown.push(`${id} ${name}`));
for (const file of readdirSync(join(root, 'tests')).filter(f => f.endsWith('_tests.blood'))) {
  for (const m of readFileSync(join(root, 'tests', file), 'utf8').matchAll(/^test "([A-Z]{3}-\d\d(?:, [A-Z]{3}-\d\d)*) (.*?)"/gm)) for (const id of m[1].split(', ')) see(id, m[2]);
}
for (const m of readFileSync(join(root, 'tools/ui-test.mjs'), 'utf8').matchAll(/check\('([A-Z]{3}-\d\d) (.*?)'/g)) see(m[1], m[2]);
const missing = [...wanted].filter(([, r]) => r.status === 'done' && r.tests.length === 0).map(([id]) => id);
if (process.argv.includes('--check')) {
  if (missing.length) console.error(`marked done without a test: ${missing.join(', ')}`);
  if (unknown.length) console.error(`tests for unknown requirements: ${unknown.join('; ')}`);
  process.exit(missing.length + unknown.length ? 1 : 0);
}
for (const [id, r] of wanted) console.log(`${id}  ${r.status.padEnd(8)} ${r.tests.length} tests`);
