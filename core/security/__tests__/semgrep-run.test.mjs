// Ported from <upstream> scripts/security/__tests__/semgrep-run.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md), part 1 (part 2: semgrep-run-bypass.test.mjs).
// SEC-GATE-2: Semgrep runner - pure functions on synthetic data, strictness, config read from origin/<default branch>, a missing Semgrep, timeout, warnings.
// The product `.semgrep/` is replaced by a temp project; Semgrep is never installed and nothing touches the network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { core, isTimeout, run, runSelfTest, materializeConfig, readVersion, trackedCache, venvDir } from '../semgrep.mjs';
import { loadSemgrepData } from '../gate-data.mjs';
import { makeGateProject, putSemgrepConfig, put, goodLock, SEMGREP_DATA, VERSION } from './gate-helper.mjs';

const { fingerprintLine, toFindings, diffBaseline, evaluateBaseline, mergeBaseline, decideStrictness, semgrepWarnings, splitWarnings, lockfileProblems, acceptedWarningProblems } = core;
const TODAY = '2026-10-21';
const f = (over = {}) => ({ rule: 'html-injection', file: 'ui/src/a.ts', line: 3, fingerprint: fingerprintLine('el.innerHTML = x;'), ...over });
const entry = (over = {}) => ({ ...f(), owner: 'vlastník', reason: 'existující nález, opraví SEC-AUDIT-1', added: TODAY, expires: '2027-01-19', ...over });
const BIN = join(import.meta.dirname, '..', 'bin', 'semgrep-run.mjs');
const HINTED = { ...SEMGREP_DATA, installHint: 'run install-semgrep.sh' };
const project = (data = HINTED) => { const dir = makeGateProject({ semgrep: data }); putSemgrepConfig(dir); return dir; };

describe('semgrep-run: baseline a otisk', () => {
  test('otisk řádku ignoruje odsazení a mezery, rozliší jiný text', () => {
    assert.equal(fingerprintLine('  el.innerHTML  = x;'), fingerprintLine('el.innerHTML = x;'));
    assert.notEqual(fingerprintLine('el.innerHTML = x;'), fingerprintLine('el.innerHTML = y;'));
  });
  test('nález mimo baseline = nový; posun řádku nevadí; jiný soubor / pravidlo je nový', () => {
    assert.equal(diffBaseline([f()], []).fresh.length, 1);
    assert.equal(diffBaseline([f({ line: 99 })], [entry()]).fresh.length, 0);
    assert.equal(diffBaseline([f({ file: 'ui/src/b.ts' })], [entry()]).fresh.length, 1);
    assert.equal(diffBaseline([f({ rule: 'code-exec' })], [entry()]).fresh.length, 1);
  });
  test('baseline je multiset; zmizelý nález → „smaž z baseline“', () => {
    assert.equal(diffBaseline([f(), f({ line: 8 })], [entry()]).fresh.length, 1);
    assert.equal(diffBaseline([], [entry()]).stale.length, 1);
  });
  test('záznam baseline: owner, důvod ≥ 20 znaků, added, expires nejvýš 90 dní', () => {
    assert.deepEqual(evaluateBaseline([entry()], TODAY).problems, []);
    for (const bad of [{ owner: '' }, { reason: 'krátký' }, { added: 'včera' }, { expires: '2027-01-20' }, { expires: '2026-10-20' }]) {
      assert.ok(evaluateBaseline([entry(bad)], TODAY).problems.length > 0, JSON.stringify(bad));
    }
    assert.ok(evaluateBaseline({}, TODAY).problems.length > 0);
  });
  test('prošlá expirace se hlásí (jako auditAllowlist), platný záznam ne', () => {
    assert.equal(evaluateBaseline([entry()], '2027-01-19').expired.length, 0);
    assert.equal(evaluateBaseline([entry()], '2027-01-20').expired.length, 1);
  });
  test('--update-baseline: nové nálezy bez owner/reason nevzniknou, existující zůstanou beze změny', () => {
    const old = [entry({ reason: 'původní důvod, který zůstane' })];
    assert.throws(() => mergeBaseline(old, [f(), f({ rule: 'code-exec' })], { today: TODAY }), /--owner/);
    const merged = mergeBaseline(old, [f(), f({ rule: 'code-exec' })], { owner: 'vlastník', reason: 'nový nález, opraví úkol po auditu', today: TODAY });
    assert.equal(merged.find((m) => m.rule === 'html-injection').reason, 'původní důvod, který zůstane');
    assert.equal(merged.find((m) => m.rule === 'code-exec').expires, '2027-01-19');
  });
  test('toFindings: id pravidla bez předpony cesty, text řádku ze čtečky', () => {
    const [r] = toFindings({ results: [{ check_id: 'a.b.code-exec', path: 'x\\y.ts', start: { line: 2 } }] }, (file, line) => `${file}:${line}`);
    assert.deepEqual([r.rule, r.file, r.fingerprint], ['code-exec', 'x/y.ts', fingerprintLine('x/y.ts:2')]);
  });
});

describe('semgrep-run: závaznost (vzor deps-audit)', () => {
  const ctx = (o) => decideStrictness({ hasBase: true, ahead: true, changedFiles: ['ui/src/a.ts'], ...o });
  test('PR mimo .semgrep je nezávazný, PR měnící .semgrep/** (rules, VERSION, baseline, lockfile) závazný', () => {
    assert.equal(ctx({}).strict, false);
    for (const p of ['.semgrep/rules/x.yml', '.semgrep/VERSION', '.semgrep/baseline.json', '.semgrep/requirements.txt', '.semgrep/accepted-warnings.json']) assert.equal(ctx({ changedFiles: [['docs', 'a.md'].join('/'), p] }).strict, true, p);
  });
  test('master / hlídač masteru, chybějící základ, neznámý rozdíl, SEMGREP_STRICT=1 → závazný (fail closed)', () => {
    assert.equal(ctx({ ahead: false }).strict, true);
    assert.equal(ctx({ hasBase: false }).strict, true);
    assert.equal(ctx({ changedFiles: null }).strict, true);
    assert.equal(ctx({ envStrict: true }).strict, true);
  });
});

describe('semgrep-run: konfigurace z origin/master, ne ze stromu PR', () => {
  const sh = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, env: cleanGitEnv(), encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  function repoWithMaster(masterFiles) {
    const dir = mkdtempSync(join(tmpdir(), 'semgrep-cfg-'));
    sh(dir, 'init', '-q');
    sh(dir, 'config', 'user.email', 't@t'); sh(dir, 'config', 'user.name', 't');
    for (const [p, c] of Object.entries(masterFiles)) { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), c); }
    sh(dir, 'add', '-A'); sh(dir, 'commit', '-qm', 'master');
    sh(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    return dir;
  }
  test('závazný běh čte baseline, pravidla i VERSION z origin/master; PR je zúžit ani vypnout nemůže', () => {
    const dir = repoWithMaster({ '.semgrep/VERSION': '1.0.0\n', '.semgrep/baseline.json': '[]\n', '.semgrep/rules/a.yml': 'rules: []\n' });
    try {
      // „PR“ upraví strom: nová verze, baseline s výjimkou, prázdná pravidla
      writeFileSync(join(dir, '.semgrep/VERSION'), '9.9.9\n');
      writeFileSync(join(dir, '.semgrep/baseline.json'), '[{"x":1}]\n');
      writeFileSync(join(dir, '.semgrep/rules/a.yml'), '# zúženo\n');
      const cfg = materializeConfig(dir, true);
      assert.equal(cfg.source, 'origin/main');
      assert.notEqual(cfg.dir, dir);
      assert.equal(readVersion(cfg.dir), '1.0.0');
      assert.equal(readFileSync(join(cfg.dir, '.semgrep/baseline.json'), 'utf8'), '[]\n');
      assert.equal(readFileSync(join(cfg.dir, '.semgrep/rules/a.yml'), 'utf8'), 'rules: []\n');
      rmSync(cfg.dir, { recursive: true, force: true });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('nezávazný běh čte strom; master bez .semgrep/ = BOOTSTRAP (jen do prvního sloučení); chybějící origin/master = chyba', () => {
    const dir = repoWithMaster({ 'README.md': 'x\n' });
    try {
      assert.equal(materializeConfig(dir, false).dir, dir);
      assert.match(materializeConfig(dir, true).source, /BOOTSTRAP/);
      sh(dir, 'update-ref', '-d', 'refs/remotes/origin/main');
      assert.ok(materializeConfig(dir, true).error);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('v gitu nesmí být .cache (podvržený nástroj)', () => {
    const dir = repoWithMaster({ '.cache/semgrep-venv/bin/semgrep': '#!/bin/sh\necho {}\n' });
    try { assert.deepEqual(trackedCache(dir), ['.cache/semgrep-venv/bin/semgrep']); } finally { rmSync(dir, { recursive: true, force: true }); }
    const clean = repoWithMaster({ 'README.md': 'x\n' });
    try { assert.deepEqual(trackedCache(clean), []); } finally { rmSync(clean, { recursive: true, force: true }); }
  });
});

describe('semgrep-run: chybějící Semgrep nikdy není úspěch', () => {
  const emptyEnv = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, PATH: '/nonexistent', RUNNER_ENVIRONMENT: '' });
  test('sebetest bez Semgrepu: fixtury jsou PŘESKOČENO (skipped, ok = false), nikdy zelená', () => {
    const dir = project();
    try {
      const r = runSelfTest(dir, loadSemgrepData(dir), { binary: null, install: false, selfHosted: false }).find((x) => x.label.startsWith('semgrep --test'));
      assert.equal(r.ok, false);
      assert.equal(r.skipped, true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('CLI --self-test bez Semgrepu: nezávazný exit 0 s varováním PŘESKOČENO, závazný exit 1', () => {
    const emptyHome = mkdtempSync(join(tmpdir(), 'semgrep-nohome-'));
    const dir = project();
    try {
      const cli = (...a) => spawnSync(process.execPath, [BIN, `--root=${dir}`, '--self-test', ...a], { encoding: 'utf8', env: emptyEnv(emptyHome) });
      const soft = cli('--no-strict', '--tools-dir=/nonexistent/tools');
      assert.equal(soft.status, 0, soft.stdout + soft.stderr);
      assert.match(soft.stdout, /PŘESKOČENO/);
      assert.match(soft.stdout, /NEMÁME důkaz/);
      const hard = cli('--strict', '--tools-dir=/nonexistent/tools');
      assert.equal(hard.status, 1, hard.stdout + hard.stderr);
    } finally { rmSync(emptyHome, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); }
  });
  test('CLI běh bez Semgrepu a bez Pythonu: nezávazný exit 0 (žlutá), závazný exit 1 (červená)', () => {
    const emptyHome = mkdtempSync(join(tmpdir(), 'semgrep-nohome-'));
    const dir = project();
    try {
      const cli = (...a) => spawnSync(process.execPath, [BIN, `--root=${dir}`, ...a], { encoding: 'utf8', env: emptyEnv(emptyHome) });
      const soft = cli('--no-strict', '--use-tree', '--tools-dir=/nonexistent/tools');
      assert.equal(soft.status, 0, soft.stdout + soft.stderr);
      assert.match(soft.stderr, /PŘESKOČENA/);
      assert.equal(cli('--no-strict', '--use-tree', '--tools-dir=/nonexistent/tools', '--fail-on-skip').status, 1, 'T88e: a skipped scan is not clean');
      const hard = cli('--strict', '--use-tree', '--tools-dir=/nonexistent/tools');
      assert.equal(hard.status, 1, hard.stdout + hard.stderr);
      assert.match(hard.stderr, /v závazném běhu je to chyba/);
    } finally { rmSync(emptyHome, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('semgrep-run: timeout, varování, lockfile', () => {
  test('podproces má timeout: dlouho běžící příkaz je zabit a rozpoznán', () => {
    const r = run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 300);
    assert.equal(isTimeout(r), true);
  });
  test('varování Semgrepu (syntax error, timeout) se převedou na seznam; schválená výjimka je kryje, zbytek zůstane', () => {
    const json = { errors: [{ level: 'warn', type: ['PartialParsing', []], path: 'a.ts', message: 'Syntax error' }, { level: 'warn', type: 'Timeout', path: 'b.ts', message: 'timeout' }, { level: 'error', type: 'x', message: 'chyba' }] };
    const w = semgrepWarnings(json);
    assert.deepEqual(w.map((x) => x.type), ['PartialParsing', 'Timeout']);
    const acc = [{ type: 'PartialParsing', path: 'a.ts' }, { type: 'PartialParsing', path: 'zmizel.ts' }];
    const s = splitWarnings(w, acc);
    assert.deepEqual(s.open.map((x) => x.path), ['b.ts']);
    assert.deepEqual(s.unused.map((x) => x.path), ['zmizel.ts']);
  });
  test('accepted-warnings: stejná pravidla jako baseline (důvod, owner, 90 dní)', () => {
    const ok = { type: 'PartialParsing', path: 'a.ts', owner: 'vlastník', reason: 'gramatika nezná tenhle zápis typu', added: TODAY, expires: '2027-01-19' };
    assert.deepEqual(acceptedWarningProblems([ok], TODAY).problems, []);
    assert.ok(acceptedWarningProblems([{ ...ok, reason: 'x' }], TODAY).problems.length > 0);
  });
  test('lockfile: musí připínat semgrep==VERSION, každý balíček má sha256 hash, žádný jiný index', () => {
    const good = goodLock('1.2.3');
    assert.deepEqual(lockfileProblems(good, '1.2.3'), []);
    assert.ok(lockfileProblems(good, '1.2.4').length > 0);
    assert.ok(lockfileProblems(`${good}pbez==1.0\n`, '1.2.3').some((p) => /bez hashe/.test(p)));
    assert.ok(lockfileProblems(`--extra-index-url https://evil.example/simple\n${good}`, '1.2.3').length > 0);
  });
  test('repo: lockfile sedí s VERSION a Semgrep žije mimo checkout', () => {
    const dir = project();
    try {
      assert.deepEqual(lockfileProblems(readFileSync(join(dir, '.semgrep/requirements.txt'), 'utf8'), readVersion(dir)), []);
      assert.ok(!venvDir(readVersion(dir)).startsWith(dir));
      assert.equal(readVersion(dir), VERSION);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

void put;
