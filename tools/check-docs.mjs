// Checks the README and the guides: every Blood example is part of a program under examples/, which the
// compiler and the tests see, and every link and picture is there. Usage: node tools/check-docs.mjs
// `tools/install-test.mjs` checks the examples of package.blood.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFileSync(join(root, f), 'utf8');
const sources = readdirSync(join(root, 'examples')).flatMap(d => readdirSync(join(root, 'examples', d)).filter(f => f.endsWith('.blood')).map(f => read(join('examples', d, f))));
const pages = ['README.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'SECURITY.md', ...['docs', 'docs/spec'].flatMap(d => readdirSync(join(root, d)).filter(f => f.endsWith('.md')).map(f => `${d}/${f}`))];
// The name that GitHub gives to a heading.
const anchor = h => h.replace(/[`*]/g, '').trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
const anchors = f => new Set([...read(f).replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^#+ (.*)$/gm)].map(m => anchor(m[1])));

const problems = [];
let examples = 0;
for (const page of pages) {
  const text = read(page);
  for (const [, block] of text.matchAll(/^ *```blood\n([\s\S]*?)\n *```$/gm)) {
    if (/^\s*(Package|Dep) \{/.test(block)) continue;
    examples++;
    if (!sources.some(s => s.includes(block))) problems.push(`${page}: this is in no example:\n${block}\n`);
  }
  const prose = text.replace(/^ *```[\s\S]*?^ *```$/gm, '');
  const links = [...prose.matchAll(/\]\(([^)\s]+)\)/g), ...prose.matchAll(/(?:src|srcset|href)="([^"]+)"/g)].map(m => m[1]);
  for (const link of links) {
    if (/^(https?|mailto):/.test(link)) continue;
    const [path, hash] = link.split('#');
    const target = path ? relative(root, join(root, dirname(page), path)) : page;
    if (!existsSync(join(root, target))) problems.push(`${page} links to ${link}, which is not there`);
    else if (hash && target.endsWith('.md') && !anchors(target).has(hash)) problems.push(`${page} links to ${link}, and there is no such heading`);
  }
  for (const [, image] of prose.matchAll(/<img(?![^>]*\balt=")([^>]*)>/g)) problems.push(`${page}: a picture has no alt text: ${image}`);
}
for (const p of problems) console.error(p);
if (!examples || problems.length) process.exitCode = 1;
