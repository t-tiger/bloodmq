// Installs bloodmq into new projects, the way the docs say, and tests a program there. A package can
// work inside this repository and still ask for more than its manifest declares.
// Usage: node tools/install-test.mjs   It takes the files of the working tree, committed or not.
import { execFile } from 'node:child_process';
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'bloodmq-install-'));
const repo = join(dir, 'bloodmq');
const env = { ...process.env, BLOOD_PKG_ALLOW_LOCAL: '1', BLOOD_PKG_CACHE: join(dir, 'cache'), BLOOD_NO_VERDICT_CACHE: '1' };
const run = (cwd, cmd, ...args) => new Promise((done, fail) => execFile(cmd, args, { cwd, env, maxBuffer: 1 << 28 }, (error, out, err) => (error ? fail(new Error(`${cmd} ${args.join(' ')}\n${out}${err}`)) : done(out + err))));
const read = f => readFileSync(join(root, f), 'utf8');
const blocks = page => [...read(page).matchAll(/^ *```blood\n([\s\S]*?)\n *```$/gm)].map(m => m[1]);

try {
  // Other packages are not what this tests, so it copies those that were downloaded before. bloodmq
  // cannot be among them, because its address is new each time.
  const downloaded = join(homedir(), '.cache/blood/v1/pkgs');
  if (existsSync(downloaded)) cpSync(downloaded, env.BLOOD_PKG_CACHE, { recursive: true, mode: constants.COPYFILE_FICLONE });
  const files = (await run(root, 'git', 'ls-files', '-co', '--exclude-standard', '-z')).split('\0').filter(Boolean);
  for (const f of files) { try { cpSync(join(root, f), join(repo, f)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  await run(repo, 'git', 'init', '-q', '-b', 'main');
  await run(repo, 'git', 'add', '-A');
  await run(repo, 'git', '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'test');
  await run(repo, 'git', 'tag', 'v0.2.0');

  const manifest = blocks('docs/getting-started.md').find(b => b.startsWith('Package {'));
  const deps = page => blocks(page).find(b => /^\s*Dep \{/.test(b));
  const projects = {
    quickstart: { source: 'quickstart' },
    embedded: { source: 'embedded', deps: deps('docs/dashboard.md') },
    outbox: { source: 'guide', deps: `${deps('docs/transactions.md')}\n        Dep { name: "sql.sqlite", source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }`, grants: '        Grant { source: .Blood, via: ["sql.sqlite", "bsqlite"], caps: [.Clock, .Fs, .Random, .Stdio] }\n' },
  };
  await Promise.all(Object.entries(projects).map(async ([name, p]) => {
    const home = join(dir, name);
    mkdirSync(home);
    let text = manifest.replace('    ]\n    grants: [\n', `${p.deps ?? ''}\n    ]\n    grants: [\n${p.grants ?? ''}`);
    text = text.replaceAll('https://github.com/t-tiger/bloodmq.git', pathToFileURL(repo).href);
    if (/github\.com/.test(text)) throw new Error('the manifest in the docs names another repository');
    if (p.source === 'guide') text = text.replace('    entry: "app.main"\n', '');
    writeFileSync(join(home, 'package.blood'), text);
    cpSync(join(root, '.tool-versions'), join(home, '.tool-versions'));
    const from = join(root, 'examples', p.source);
    for (const f of (await run(from, 'ls')).split('\n').filter(f => f.endsWith('.blood') && f !== 'package.blood')) {
      writeFileSync(join(home, f), readFileSync(join(from, f), 'utf8').replace(/^namespace .*$/m, 'namespace app'));
    }
    await run(home, 'blood', 'pkg', 'lock');
    // Blood's own cache would keep the results of these folders after they are gone.
    const db = ['--db', join(dir, `db-${name}`)];
    await run(home, 'blood', 'check', ...db);
    const result = await run(home, 'blood', 'test', ...db);
    if (!/ passed=[1-9]\d* failed=0 skipped=0 refused=0/.test(result)) throw new Error(result);
    if (p.source !== 'guide') await run(home, 'blood', 'build', ...db, 'app.main', '-o', join(home, 'app'));
    console.log(`${name}: installed, checked, ${/passed=(\d+)/.exec(result)[1]} tests passed`);
  }));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
