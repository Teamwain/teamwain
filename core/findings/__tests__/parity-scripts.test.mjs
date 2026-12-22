// Parity port of upstream findings/__tests__/scripts.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (synthetic ledgers: prefix DEM, repo demo; see helpers.mjs).
// Skripty evidence nálezů (C6, D98): add, verify, status, import-inbox.
// node --test na syntetice v tmp — skutečný repo se nemění.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addFinding, createExclusive } from '../add.mjs';
import { verifyFinding, classify, stripAnsi, applyResult, linkNodeModules } from '../verify.mjs';
import { repoStatus, appStatus } from '../status.mjs';
import { importInbox } from '../import-inbox.mjs';
import { lintRepo } from '../lint.mjs';
import { loadAllowlist, matchAllowlist } from '../lib/model.mjs';
import { splitFinding } from '../lib/yaml.mjs';
import { makeRepo, finding } from './helpers.mjs';
import { FINDINGS_DIR } from './helpers.mjs';
import { cleanGitEnv } from '../lib/clean-git-env.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ADD = resolve(HERE, '..', 'bin', 'add.mjs');
const F = (id) => `${FINDINGS_DIR}/${id}.md`;
const fields = { title: 'Tlačítko nic nedělá', area: 'admin', severity: 'P2', source: 'chat 23. 9.' };

// ── add ────────────────────────────────────────────────────────────────────

test('add: první nález je DEM-001 ve stavu INBOX, INBOX.md se nemění, lint čistý', () => {
  const { root } = makeRepo();
  const inboxBefore = readFileSync(join(root, FINDINGS_DIR, 'INBOX.md'), 'utf8');
  const r = addFinding(root, fields, { date: '2026-09-23' });
  assert.equal(r.id, 'DEM-001');
  const { header } = splitFinding(readFileSync(join(root, r.file), 'utf8'));
  assert.equal(header.status, 'INBOX');
  assert.equal(header.verify.failed_at, null);
  // společný INBOX.md je archiv: nový nález do něj nepíše (dva PR s nálezy by měly konflikt na jeho konci)
  assert.equal(readFileSync(join(root, FINDINGS_DIR, 'INBOX.md'), 'utf8'), inboxBefore);
  const lint = lintRepo(root, {});
  assert.deepEqual(lint.errors, []);
  assert.deepEqual(lint.warnings.filter((w) => !/baseline/.test(w.msg)), []);
});

test('add: další volné číslo za maximem; existující soubor se nikdy nepřepíše', () => {
  const { root, write } = makeRepo();
  write(F('DEM-004'), finding('DEM-004'));
  const before = readFileSync(join(root, F('DEM-004')), 'utf8');
  assert.equal(addFinding(root, fields).id, 'DEM-005');
  assert.equal(readFileSync(join(root, F('DEM-004')), 'utf8'), before);
});

test('add: zastaralý kandidát (souběh) → EEXIST, další číslo; cizí soubor zůstane beze změny', () => {
  // Simulace souběhu deterministicky: session A spočítala kandidáta DEM-001,
  // mezitím session B DEM-001 i DEM-002 založila. A nesmí nic přepsat.
  const { root, write } = makeRepo();
  write(F('DEM-001'), 'SESSION B — 1');
  write(F('DEM-002'), 'SESSION B — 2');
  const id = createExclusive(join(root, FINDINGS_DIR), 1, (x) => `SESSION A — ${x}`, 'DEM');
  assert.equal(id, 'DEM-003');
  assert.equal(readFileSync(join(root, F('DEM-001')), 'utf8'), 'SESSION B — 1');
  assert.equal(readFileSync(join(root, F('DEM-002')), 'utf8'), 'SESSION B — 2');
  assert.equal(readFileSync(join(root, F('DEM-003')), 'utf8'), 'SESSION A — DEM-003');
});

test('add: neplatná oblast / závažnost / prázdný titulek → chyba, nic nevznikne', () => {
  const { root } = makeRepo();
  assert.throws(() => addFinding(root, { ...fields, area: 'frontend' }), /--area/);
  assert.throws(() => addFinding(root, { ...fields, severity: 'high' }), /--severity/);
  assert.throws(() => addFinding(root, { ...fields, title: '  ' }), /--title/);
  assert.deepEqual(readdirSync(join(root, FINDINGS_DIR)).filter((n) => n.startsWith('DEM-')), []);
});

test('add: 8 procesů naráz → 8 různých čísel, 8 souborů, INBOX.md beze změny', async () => {
  const { root } = makeRepo();
  const inboxBefore = readFileSync(join(root, FINDINGS_DIR, 'INBOX.md'), 'utf8');
  const N = 8;
  const run = (i) => new Promise((res) => {
    const p = spawn(process.execPath, [ADD, `--root=${root}`, '--title', `souběh ${i}`, '--area', 'web', '--severity', 'P3', '--source', 'test'], { stdio: 'pipe' });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });
  const results = await Promise.all(Array.from({ length: N }, (_, i) => run(i)));
  assert.ok(results.every((r) => r.code === 0), results.map((r) => r.out).join('\n'));
  const ids = results.map((r) => r.out.match(/DEM-\d{3}/)[0]);
  assert.equal(new Set(ids).size, N, `čísla: ${ids.join(' ')}`);
  const files = readdirSync(join(root, FINDINGS_DIR)).filter((n) => /^DEM-\d{3}\.md$/.test(n));
  assert.equal(files.length, N);
  assert.equal(readFileSync(join(root, FINDINGS_DIR, 'INBOX.md'), 'utf8'), inboxBefore);
  // každý soubor nese vlastní titulek — nic se nepřepsalo
  const titles = files.map((f) => splitFinding(readFileSync(join(root, FINDINGS_DIR, f), 'utf8')).header.title);
  assert.equal(new Set(titles).size, N);
  assert.deepEqual(lintRepo(root, {}).errors, []);
});

test('add: dva PR s různými nálezy se na gitu sloučí bez konfliktu a lint je čistý (INBOX.md nikdo neupravuje)', () => {
  const { root } = makeRepo();
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf8', env: cleanGitEnv() }).trim();
  g('init', '-q', '-b', 'master');
  addFinding(root, fields, { date: '2026-09-23' }); // DEM-001 už v masteru
  g('add', '-A'); g('commit', '-q', '-m', 'základ');
  // dvě větve, každá založí jeden nález (čísla zvolená tak, aby se nepřekrývala — kolizi čísel řeší add/add na souboru)
  g('switch', '-q', '-c', 'pr-a');
  addFinding(root, { ...fields, title: 'Nález z PR A' }, { date: '2026-10-08', startAt: 2 });
  g('add', '-A'); g('commit', '-q', '-m', 'A');
  g('switch', '-q', 'master'); g('switch', '-q', '-c', 'pr-b');
  addFinding(root, { ...fields, title: 'Nález z PR B' }, { date: '2026-10-08', startAt: 3 });
  g('add', '-A'); g('commit', '-q', '-m', 'B');
  // „update-branch": master + A, potom B nad ním — dřív konflikt na konci INBOX.md
  g('switch', '-q', 'master'); g('merge', '-q', '--no-edit', 'pr-a');
  g('switch', '-q', 'pr-b'); g('merge', '-q', '--no-edit', 'master');
  const ids = readdirSync(join(root, FINDINGS_DIR)).filter((n) => /^DEM-\d{3}\.md$/.test(n));
  assert.deepEqual(ids, ['DEM-001.md', 'DEM-002.md', 'DEM-003.md']);
  assert.deepEqual(lintRepo(root, {}).errors, []);
});

// ── verify ─────────────────────────────────────────────────────────────────

function gitRepo() {
  const repo = makeRepo();
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo.root, encoding: 'utf8', env: cleanGitEnv() }).trim();
  g('init', '-q', '-b', 'master');
  repo.write('scripts/lib/sum.mjs', 'export const sum = (a, b) => a - b; // chyba\n');
  g('add', '-A'); g('commit', '-q', '-m', 'bug');
  repo.write('scripts/lib/sum.mjs', 'export const sum = (a, b) => a + b;\n');
  repo.write('scripts/lib/sum.test.mjs', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sum } from './sum.mjs';\ntest('sum', () => assert.equal(sum(2, 3), 5));\n");
  g('add', '-A'); g('commit', '-q', '-m', 'fix + test');
  const fix = g('rev-parse', 'HEAD');
  const bug = g('rev-parse', 'HEAD^');
  return { ...repo, g, fix, bug };
}

const verifyBlock = ({ command = 'node --test scripts/lib/sum.test.mjs', tests = '[scripts/lib/sum.test.mjs]', fix }) => (
  `\n  command: "${command}"\n  tests: ${tests}\n  fix_commit: ${fix.slice(0, 9)}\n  failed_at: null\n  passed_at: null\n  manual: null`
);
const quiet = { log: () => {}, timeoutS: 60 };

test('verify: selže před opravou (test přenesený z opravy), projde s opravou; bez --apply nic nezapíše', async () => {
  const r = gitRepo();
  r.write(F('DEM-001'), finding('DEM-001', { verify: verifyBlock({ fix: r.fix }) }));
  const before = readFileSync(join(r.root, F('DEM-001')), 'utf8');
  const res = await verifyFinding(r.root, 'DEM-001', quiet);
  assert.equal(res.before.kind, 'test-fail', res.before.out);
  assert.equal(res.after.kind, 'pass', res.after.out);
  assert.equal(res.ok, true);
  assert.equal(res.applied, false);
  assert.equal(readFileSync(join(r.root, F('DEM-001')), 'utf8'), before, 'bez --apply beze změny');
  assert.equal(r.g('worktree', 'list').split('\n').length, 1, 'dočasné worktree uklizené');
});

test('verify --apply: zapíše failed_at/passed_at a FIXED jen do toho jednoho souboru; lint pak projde', async () => {
  const r = gitRepo();
  r.write(F('DEM-001'), finding('DEM-001', { verify: verifyBlock({ fix: r.fix }) }));
  r.write(F('DEM-002'), finding('DEM-002', { verify: verifyBlock({ fix: r.fix }) }));
  const other = readFileSync(join(r.root, F('DEM-002')), 'utf8');
  const res = await verifyFinding(r.root, 'DEM-001', { ...quiet, apply: true });
  assert.equal(res.applied, true);
  const { header } = splitFinding(readFileSync(join(r.root, F('DEM-001')), 'utf8'));
  assert.equal(header.verify.failed_at, r.bug.slice(0, 9));
  assert.equal(header.verify.passed_at, r.fix.slice(0, 9));
  assert.equal(header.status, 'FIXED');
  assert.equal(readFileSync(join(r.root, F('DEM-002')), 'utf8'), other, 'druhý nález nedotčen');
  assert.deepEqual(lintRepo(r.root, {}).errors, []);
});

test('verify: bez přeneseného testu před opravou „nenalezeno" — to NENÍ důkaz, --apply nic nezapíše', async () => {
  const r = gitRepo();
  r.write(F('DEM-001'), finding('DEM-001', { verify: verifyBlock({ fix: r.fix, tests: '[]' }) }));
  const res = await verifyFinding(r.root, 'DEM-001', { ...quiet, apply: true });
  assert.equal(res.before.kind, 'no-tests');
  assert.equal(res.ok, false);
  assert.equal(res.applied, false);
  assert.equal(splitFinding(readFileSync(join(r.root, F('DEM-001')), 'utf8')).header.verify.failed_at, null);
});

test('verify: „oprava", po které test pořád padá → neověřeno', async () => {
  const r = gitRepo();
  r.write('scripts/lib/sum.mjs', 'export const sum = () => 0;\n');
  r.g('add', '-A'); r.g('commit', '-q', '-m', 'rozbití');
  const broken = r.g('rev-parse', 'HEAD');
  r.write(F('DEM-001'), finding('DEM-001', { verify: verifyBlock({ fix: broken }) }));
  const res = await verifyFinding(r.root, 'DEM-001', quiet);
  assert.equal(res.after.kind, 'test-fail');
  assert.equal(res.ok, false);
});

test('verify: příkaz mimo allowlist se nespustí', async () => {
  const r = gitRepo();
  r.write(F('DEM-001'), finding('DEM-001', { verify: verifyBlock({ fix: r.fix, command: 'node -e process.exit(1)' }) }));
  await assert.rejects(verifyFinding(r.root, 'DEM-001', quiet), /není na seznamu povolených/);
  r.write(F('DEM-001'), finding('DEM-001', { verify: verifyBlock({ fix: r.fix, command: 'node --test scripts/lib/sum.test.mjs; rm -rf x' }) }));
  await assert.rejects(verifyFinding(r.root, 'DEM-001', quiet), /není na seznamu povolených/);
});

test('verify: jen jedno ID — glob / seznam odmítne CLI (exit 2)', () => {
  const VERIFY = resolve(HERE, '..', 'bin', 'verify.mjs');
  const { root } = makeRepo();
  for (const args of [['DEM-001', 'DEM-002'], ['DEM-*'], []]) {
    let code = 0;
    try { execFileSync(process.execPath, [VERIFY, ...args, `--root=${root}`], { stdio: 'pipe' }); } catch (e) { code = e.status; }
    assert.equal(code, 2, `args ${args.join(' ')}`);
  }
});

test('verify: classify rozliší selhání testu od chybějícího testu a chyby spuštění', () => {
  assert.equal(classify(0, ''), 'pass');
  assert.equal(classify(1, 'Tests:       4 failed, 8 passed, 12 total'), 'test-fail');
  assert.equal(classify(1, '# pass 0\n# fail 1'), 'test-fail');
  assert.equal(classify(1, 'No tests found, exiting with code 1'), 'no-tests');
  assert.equal(classify(1, "Could not find '/x/a.test.mjs'"), 'no-tests');
  assert.equal(classify(1, 'Test suite failed to run\nTS2307: Cannot find module'), 'run-error');
});

test('verify: classify s ANSI barvami v souhrnu vitestu/jestu je pořád test-fail, ne run-error (DEM-099)', () => {
  const E = '\u001b';
  // skutečný tvar vitestu: „Tests" a počet odděleny barevnou sekvencí
  const vitest = ` ${E}[2m   Tests ${E}[22m ${E}[1m${E}[31m1 failed${E}[39m${E}[22m${E}[90m | ${E}[39m${E}[32m3 passed${E}[39m`;
  assert.equal(classify(1, vitest), 'test-fail');
  assert.equal(classify(1, `${E}[1mTests:${E}[22m       ${E}[31m4 failed${E}[39m, 8 passed`), 'test-fail');
  assert.equal(classify(1, `${E}[31mNo tests found${E}[39m, exiting`), 'no-tests');
  // sebetest: bez odstranění ANSI by tentýž vstup neprošel regulárním výrazem na „Tests  N failed"
  assert.equal(/Tests:?\s+\d+ failed/.test(vitest), false);
  assert.equal(/Tests:?\s+\d+ failed/.test(stripAnsi(vitest)), true);
  assert.equal(stripAnsi(`${E}[1;31mchyba${E}[0m`), 'chyba');
  assert.equal(stripAnsi('bez barev'), 'bez barev');
});

test('verify: applyResult mění jen dva řádky verify a stav, text beze změny', () => {
  const src = finding('DEM-001', { status: 'UNVERIFIED', verify: verifyBlock({ fix: 'abcdef123' }) }, 'Text s $1 a $& zůstane.\n');
  const out = applyResult(src, { failedAt: '111111111', passedAt: '222222222' });
  assert.match(out, /  failed_at: 111111111/);
  assert.match(out, /  passed_at: 222222222/);
  assert.match(out, /^status: FIXED$/m);
  assert.ok(out.endsWith('Text s $1 a $& zůstane.\n'));
});

// ── status ─────────────────────────────────────────────────────────────────

test('status: otevřené podle závažnosti; APP repo nedostupné = řádek, ne chyba', () => {
  const { root, write } = makeRepo();
  write(F('DEM-001'), finding('DEM-001', { severity: 'P3' }));
  write(F('DEM-002'), finding('DEM-002', { severity: 'P1' }));
  write(F('DEM-003'), finding('DEM-003', { status: 'WONTFIX', reason: '"x"' }));
  const s = repoStatus(root, 'DEM');
  assert.deepEqual(s.items.map((i) => i.id), ['DEM-002', 'DEM-001']);
  assert.equal(s.legacyNotMigrated, 2);
  const app = appStatus(makeRepo({ siblings: { APP: './chybi' } }).root);
  assert.equal(app.available, false);
  assert.match(app.reason, /nenalezeno/);
});

test('status: APP repo vedle, ale bez evidence → „nedostupné" s důvodem', () => {
  const { root } = makeRepo({ siblings: { APP: './vedle' } });
  mkdirSync(join(root, 'vedle'));
  const app = appStatus(root);
  assert.equal(app.available, false);
  assert.match(app.reason, /zatím není/);
});
