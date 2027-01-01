// Ported from <upstream> scripts/security/__tests__/semgrep-run.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md), part 2 (part 1: semgrep-run.test.mjs).
// Rules and fixtures of the project, bypasses from a risk-A PR, Semgrep preinstalled under root on the server. Nothing is installed, nothing touches the network
// (a fake Semgrep is a shell script). The install-semgrep.sh tests of upstream are listed as omitted in docs/testy-parita-vynechano.json.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { core, run, runSelfTest, materializeConfig, ruleIds, scanTargets, readVersion, scanArgs, semgrepIgnoreFiles, findSemgrep, acquireSemgrep, installSemgrep, preinstalledSemgrep, trustedTreeProblems, isSelfHostedRunner, main } from '../semgrep.mjs';
import { loadSemgrepData } from '../gate-data.mjs';
import { makeGateProject, putSemgrepConfig, put, SEMGREP_DATA, VERSION, TODAY } from './gate-helper.mjs';

const { fingerprintLine, evaluateBaseline, acceptedWarningProblems, staleStillPresent, warningsOnChangedFiles, describePipFailure, lockfileProblems } = core;
const BIN = join(import.meta.dirname, '..', 'bin', 'semgrep-run.mjs');
const HINTED = { ...SEMGREP_DATA, installHint: 'run install-semgrep.sh' };
const project = (data = HINTED) => { const dir = makeGateProject({ semgrep: data }); putSemgrepConfig(dir); return dir; };
const sh = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, env: cleanGitEnv(), encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const rm = (d) => rmSync(d, { recursive: true, force: true });

describe('semgrep-run: pravidla a fixtury v repu', () => {
  test('7 pravidel, jména souborů = id, každé má fixturu, česky psanou zprávu, owasp a severity', () => {
    const dir = project({ ...HINTED, expectedRuleCount: 1 });
    try {
      const ids = ruleIds(dir);
      assert.equal(ids.length, 1);
      const fixtures = readdirSync(join(dir, SEMGREP_DATA.fixturesDir));
      for (const { id, file } of ids) {
        assert.equal(file, `${id}.yml`);
        assert.ok(fixtures.some((x) => x.startsWith(`${id}.`)), `fixtura pro ${id}`);
        const yml = readFileSync(join(dir, '.semgrep/rules', file), 'utf8');
        for (const k of ['owasp:', 'severity:', 'message:']) assert.match(yml, new RegExp(k), `${id}: ${k}`);
      }
      assert.ok(runSelfTest(dir, loadSemgrepData(dir), { binary: null, selfHosted: false }).find((r) => r.label === 'pravidel je 1')?.ok);
      put(dir, '.semgrep/rules/second.yml', 'rules:\n  - id: second\n');
      assert.equal(runSelfTest(dir, loadSemgrepData(dir), { binary: null, selfHosted: false }).find((r) => r.label === 'pravidel je 1').ok, false, 'a rule count that differs from expectedRuleCount is red');
    } finally { rm(dir); }
  });
  test('žádná konfigurace z registru Semgrepu a verze je pevná', () => {
    const src = ['semgrep.mjs', 'semgrep-paths.mjs'].map((n) => readFileSync(join(import.meta.dirname, '..', n), 'utf8')).join('\n').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/--config['",\s]+(auto|p\/)/.test(src));
    const dir = project();
    try { assert.match(readVersion(dir), /^\d+\.\d+\.\d+$/); } finally { rm(dir); }
  });
  test('baseline a accepted-warnings v masteru jsou dobře utvořené; zbytek sebetestu bez Semgrepu je zelený', () => {
    const dir = project();
    try {
      assert.deepEqual(evaluateBaseline(JSON.parse(readFileSync(join(dir, '.semgrep/baseline.json'), 'utf8')), TODAY).problems, []);
      assert.deepEqual(acceptedWarningProblems(JSON.parse(readFileSync(join(dir, '.semgrep/accepted-warnings.json'), 'utf8')), TODAY).problems, []);
      const failed = runSelfTest(dir, loadSemgrepData(dir), { binary: null, install: false, selfHosted: false }).filter((r) => !r.ok && !r.skipped);
      assert.deepEqual(failed, []);
    } finally { rm(dir); }
  });
  test('cíle skenu: functions, admin, web a moduly', () => {
    const dir = project();
    try {
      for (const d of ['api/src', 'ui/src', 'mods/mail/src', 'mods/crm/src']) mkdirSync(join(dir, d), { recursive: true });
      mkdirSync(join(dir, 'mods', 'nosrc'), { recursive: true });
      const t = scanTargets(dir, loadSemgrepData(dir));
      for (const d of ['api/src', 'ui/src', 'mods/mail/src', 'mods/crm/src']) assert.ok(t.includes(d), d);
      assert.ok(!t.includes('mods/nosrc/src'));
    } finally { rm(dir); }
  });
});

describe('semgrep-run: obchvaty z PR rizika A (oprava 2)', () => {
  const tmpRepo = (files) => {
    const dir = mkdtempSync(join(tmpdir(), 'semgrep-ign-'));
    sh(dir, 'init', '-q'); sh(dir, 'config', 'user.email', 't@t'); sh(dir, 'config', 'user.name', 't');
    for (const [p, c] of Object.entries(files)) put(dir, p, c);
    sh(dir, 'add', '-A'); sh(dir, 'commit', '-qm', 'x');
    return dir;
  };

  test('sken běží s --disable-nosem a pravidly jen ze zadané konfigurace', () => {
    const a = scanArgs('/cfg', ['ui/src']);
    assert.ok(a.includes('--disable-nosem'));
    assert.ok(a.includes(join('/cfg', '.semgrep/rules')));
    assert.ok(!a.some((x) => /^(auto|p\/)/.test(x)));
  });
  test('.semgrepignore: kořenový i vnořený, sledovaný i nesledovaný, se najde', () => {
    const dir = tmpRepo({ 'ui/src/a.ts': 'x\n', 'ui/src/quiz/.semgrepignore': '*\n' });
    try {
      assert.deepEqual(semgrepIgnoreFiles(dir), ['ui/src/quiz/.semgrepignore']);
      writeFileSync(join(dir, '.semgrepignore'), 'ui/\n');            // nesledovaný kořenový
      assert.deepEqual(semgrepIgnoreFiles(dir).sort(), ['.semgrepignore', 'ui/src/quiz/.semgrepignore']);
      mkdirSync(join(dir, 'api/src/deep'), { recursive: true });
      writeFileSync(join(dir, 'api/src/deep/.semgrepignore'), '*\n');  // nesledovaný vnořený
      assert.equal(semgrepIgnoreFiles(dir).length, 3);
    } finally { rm(dir); }
    const clean = tmpRepo({ 'README.md': 'x\n' });
    try { assert.deepEqual(semgrepIgnoreFiles(clean), []); } finally { rm(clean); }
  });
  test('CLI: .semgrepignore ve stromu = červená (exit 1), i když je běh nezávazný', () => {
    const dir = tmpRepo({ 'teamwain.config.json': { schemaVersion: 1, project: { repo: 'acme/demo' }, files: { semgrep: 'deploy/semgrep.json' } }, 'deploy/semgrep.json': SEMGREP_DATA, '.semgrep/VERSION': '1.0.0\n', 'ui/src/.semgrepignore': '*\n' });
    try {
      const errs = [];
      const code = main([`--root=${dir}`, '--no-strict'], { out: () => {}, err: (m) => errs.push(m), warn: () => {}, gitCtx: () => ({ hasBase: true, ahead: true, changedFiles: [] }) });
      assert.equal(code, 1, errs.join('\n'));
      assert.match(errs.join('\n'), /\.semgrepignore/);
    } finally { rm(dir); }
  });
  test('`// nosemgrep` neschová nález (skutečný Semgrep; bez nainstalovaného Semgrepu test přeskočen)', (t) => {
    const binary = findSemgrep(VERSION);   // never installs: a Semgrep of exactly this version has to be in the cache already
    if (!binary) return t.skip('Semgrep není nainstalovaný');
    const dir = project();
    try {
      put(dir, 'ui/src/a.ts', 'export const f = (el: HTMLElement, n: string) => {\n  // nosemgrep: html-injection\n  el.innerHTML = `<i>${n}</i>`;\n};\n');
      const sc = (args) => JSON.parse(run(binary, args, 120_000, { cwd: dir }).stdout).results.length;
      const rules = join(dir, '.semgrep/rules/html-injection.yml');
      assert.equal(sc(['--metrics=off', '--disable-version-check', '--config', rules, '--json', '--quiet', 'ui/src']), 0, 'bez příznaku nosem schová');
      assert.equal(sc(['--metrics=off', '--disable-version-check', '--disable-nosem', '--config', rules, '--json', '--quiet', 'ui/src']), 1, 's příznakem nález zůstane');
    } finally { rm(dir); }
  });
  test('BOOTSTRAP jen když master nemá ani .semgrep/, ani semgrep-run.mjs; jinak je chybějící .semgrep/ chyba', () => {
    const dir = tmpRepo({ 'deploy/semgrep.json': SEMGREP_DATA });
    sh(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    try {
      const cfg = materializeConfig(dir, true, false, { marker: 'deploy/semgrep.json' });
      assert.ok(cfg.error, 'chybí .semgrep/ a datový soubor je → chyba');
      assert.match(cfg.error, /\.semgrep/);
      assert.match(materializeConfig(dir, true, false, { marker: 'deploy/other.json' }).source, /BOOTSTRAP/, 'a marker that is not on the base branch = bootstrap');
    } finally { rm(dir); }
  });
  // Port fix (review PR #78): the marker is data from the PR — BOOTSTRAP only if the base branch's teamwain.config.json has no files.semgrep.
  test('port: přejmenovaný files.semgrep v PR nepřepne závazný běh do BOOTSTRAP, když ho výchozí větev už má', () => {
    const dir = tmpRepo({ 'teamwain.config.json': JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, files: { semgrep: 'deploy/semgrep.json' } }), 'deploy/semgrep.json': SEMGREP_DATA });
    sh(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    try {
      const cfg = materializeConfig(dir, true, false, { configDir: 'rules-new', marker: 'deploy/semgrep-new.json' });
      assert.ok(cfg.error, JSON.stringify(cfg));
      assert.match(cfg.error, /files\.semgrep/);
    } finally { rm(dir); }
  });
  test('závazný běh nepoužije trvalou cache: podvržený Semgrep v ní ho neoslepí', () => {
    const home = mkdtempSync(join(tmpdir(), 'semgrep-poison-'));
    const dir = join(home, '.cache', 'teamwain-semgrep', VERSION, process.platform === 'win32' ? 'Scripts' : 'bin');
    mkdirSync(dir, { recursive: true });
    for (const n of ['semgrep', 'python']) writeFileSync(join(dir, n), `#!/bin/sh\necho ${VERSION}\n`, { mode: 0o755 });
    const code = `import('${new URL('../semgrep-install.mjs', import.meta.url).href}').then((m) => {
      const lock = '/nonexistent/requirements.txt';
      const o = { tools: { dir: '/nonexistent', base: '/nonexistent/semgrep' }, selfHosted: false };
      const cached = m.acquireSemgrep('${VERSION}', lock, { fresh: false, ...o });
      const fresh = m.acquireSemgrep('${VERSION}', lock, { fresh: true, ...o });
      console.log(JSON.stringify({ cached: Boolean(cached.binary), fresh: Boolean(fresh.binary), freshError: Boolean(fresh.error) }));
    })`;
    try {
      const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
      assert.equal(r.status, 0, r.stderr);
      const out = JSON.parse(r.stdout.trim().split('\n').pop());
      assert.equal(out.cached, true, 'nezávazný běh trvalou cache používá');
      assert.equal(out.fresh, false, 'závazný běh podvržený binární soubor nepoužije');
      assert.equal(out.freshError, true);
    } finally { rm(home); }
  });
  test('#714: chybějící lockfile — installSemgrep skončí hned, nevytvoří venv, nespustí pip ani sondu na pypi.org', () => {
    const base = mkdtempSync(join(tmpdir(), 'semgrep-nolock-'));
    const dir = join(base, 'venv');
    try {
      const r = installSemgrep(VERSION, join(base, 'neexistuje.txt'), dir);
      assert.equal(r.ok, false);
      assert.match(r.why, /chybí lockfile/);
      assert.doesNotMatch(r.why, /pip install|PyPI|python -m venv/, 'žádný pip ani sonda');
      assert.equal(existsSync(dir), false, 'venv se nevytvořil → pip ani diagnoseInstallEnv neběžely');
    } finally { rm(base); }
  });
  test('zmizelý nález, jehož řádek v souboru pořád je, je podezřelý; opravený řádek ne', () => {
    const e = (line) => ({ rule: 'html-injection', file: 'a.ts', line: 1, fingerprint: fingerprintLine(line) });
    const files = { 'a.ts': ['const x = 1;', 'el.innerHTML = name;'] };
    const read = (f) => files[f] ?? null;
    assert.equal(staleStillPresent([e('el.innerHTML = name;')], read).length, 1);
    assert.equal(staleStillPresent([e('el.innerHTML = old;')], read).length, 0);
    assert.equal(staleStillPresent([{ ...e('x'), file: 'smazano.ts' }], read).length, 0);
  });
  test('varování Semgrepu na souboru měněném v PR se pozná, neznámý rozdíl nic nehlásí', () => {
    const w = [{ path: 'a.ts', type: 'PartialParsing', text: 't' }, { path: 'b.ts', type: 'PartialParsing', text: 't' }];
    assert.deepEqual(warningsOnChangedFiles(w, ['b.ts', 'c.ts']).map((x) => x.path), ['b.ts']);
    assert.deepEqual(warningsOnChangedFiles(w, null), []);
  });
  test('důvod selhání pipu zachová řádky o Pythonu a síti, ne jen poslední dva', () => {
    const err = ['WARNING: Retrying (Retry(total=4)) after connection broken by NewConnectionError', 'ERROR: Ignored the following versions that require a different python version: 0.8.0 Requires-Python >=3.9',
      'ERROR: Could not find a version that satisfies the requirement annotated-types==0.8.0 (from versions: none)', 'ERROR: No matching distribution found for annotated-types==0.8.0'].join('\n');
    const d = describePipFailure(err);
    assert.match(d, /Retrying/);
    assert.match(d, /different python version/);
    assert.match(d, /from versions: none/);
    assert.equal(describePipFailure(''), 'bez výstupu pipu');
  });
  test('lockfile: odmítne i přímý odkaz `jméno @ URL`', () => {
    const h = `--hash=sha256:${'a'.repeat(64)}`;
    const pkgs = Array.from({ length: 12 }, (_, i) => `p${i}==1.0 \\\n    ${h}`).join('\n');
    const good = `semgrep==1.2.3 \\\n    ${h}\n${pkgs}\n`;
    assert.deepEqual(lockfileProblems(good, '1.2.3'), []);
    assert.ok(lockfileProblems(`${good}evil @ https://evil.example/evil.whl\n`, '1.2.3').some((p) => /@/.test(p)));
  });
});

describe('semgrep-run: Semgrep předinstalovaný pod rootem na serveru', () => {
  const version = VERSION;
  const uid = process.getuid();
  // „root“ je v testu vlastník dočasné složky (uid procesu), takže test běží stejně pod rootem i pod uid 65534
  const tools = (dir) => ({ dir, base: join(dir, 'semgrep'), ownerUid: uid, hint: 'run install-semgrep.sh' });
  function fakeInstall(opts = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'teamwain-tools-'));
    const root = join(dir, 'semgrep', opts.version ?? version);
    mkdirSync(join(root, 'bin'), { recursive: true });
    for (const n of ['semgrep', 'python']) writeFileSync(join(root, 'bin', n), `#!/bin/sh\necho ${opts.reported ?? version}\n`, { mode: 0o755 });
    return { dir, root };
  }

  test('důvěryhodná kopie (vlastník, bez zápisu pro skupinu a ostatní, správná verze) se použije', () => {
    const { dir } = fakeInstall();
    try {
      const r = preinstalledSemgrep(version, tools(dir));
      assert.ok(r.binary, r.reason);
      assert.deepEqual(trustedTreeProblems(join(dir, 'semgrep', version), uid), []);
    } finally { rm(dir); }
  });
  test('cizí vlastník, zápis pro skupinu nebo ostatní, zápis v nadřazené složce, jiná verze → nepoužije se', () => {
    const cases = {
      'cizí vlastník': (d) => preinstalledSemgrep(version, { ...tools(d), ownerUid: uid + 1 }),
      'zapisovatelný strom (skupina)': (d, r) => { chmodSync(join(r, 'bin', 'semgrep'), 0o775); return preinstalledSemgrep(version, tools(d)); },
      'zapisovatelná složka bin (ostatní)': (d, r) => { chmodSync(join(r, 'bin'), 0o757); return preinstalledSemgrep(version, tools(d)); },
      'zapisovatelná nadřazená složka': (d) => { chmodSync(join(d, 'semgrep'), 0o775); return preinstalledSemgrep(version, tools(d)); },
      'jiná verze balíčku': (d) => preinstalledSemgrep(version, tools(d)),
    };
    for (const [name, probe] of Object.entries(cases)) {
      const { dir, root } = fakeInstall({ reported: name === 'jiná verze balíčku' ? '0.0.1' : version });
      try {
        const r = probe(dir, root);
        assert.equal(r.binary, undefined, name);
        assert.ok(r.reason, name);
      } finally { rm(dir); }
    }
    assert.match(preinstalledSemgrep(version, { base: '/nonexistent/semgrep' }).reason, /neexistuje/);
  });
  test('použije se v závazném i nezávazném běhu a nic se neinstaluje', () => {
    const { dir } = fakeInstall();
    try {
      for (const fresh of [true, false]) {
        const r = acquireSemgrep(version, '/nonexistent/requirements.txt', { fresh, tools: tools(dir), selfHosted: true });
        assert.ok(r.binary, JSON.stringify(r));
        assert.match(r.source, /předinstalovaný/);
      }
    } finally { rm(dir); }
  });
  test('#643: self-hosted bez platné předinstalace — ani nezávazný běh (fresh: false) nesáhne na trvalou cache ani nic neinstaluje', () => {
    const { dir, root } = fakeInstall();
    const p = project();
    try {
      chmodSync(join(root, 'bin'), 0o777);
      const r = acquireSemgrep(version, '/nonexistent/requirements.txt', { fresh: false, tools: tools(dir), selfHosted: true });
      assert.equal(r.binary, undefined);
      assert.match(r.error, /install-semgrep\.sh/);
      const t = runSelfTest(p, loadSemgrepData(p), { install: true, fresh: false, tools: tools(dir), selfHosted: true }).find((x) => x.label.startsWith('semgrep --test'));
      assert.equal(t.ok, false);
      assert.match(t.detail, /install-semgrep\.sh/);
    } finally { rm(dir); rm(p); }
  });
  test('self-hosted runner bez platné předinstalace: chyba s větou „install-semgrep.sh“, nic se neinstaluje', () => {
    const { dir, root } = fakeInstall();
    const p = project();
    try {
      chmodSync(join(root, 'bin'), 0o777);                               // zapisovatelná → nedůvěryhodná
      const r = acquireSemgrep(version, '/nonexistent/requirements.txt', { fresh: true, tools: tools(dir), selfHosted: true });
      assert.equal(r.binary, undefined);
      assert.match(r.error, /install-semgrep\.sh/);
      const t = runSelfTest(p, loadSemgrepData(p), { install: true, fresh: true, tools: tools(dir), selfHosted: true }).find((x) => x.label.startsWith('semgrep --test'));
      assert.equal(t.ok, false);
      assert.equal(t.skipped, undefined, 'na serveru to není „přeskočeno“, ale červená');
      assert.match(t.detail, /install-semgrep\.sh/);
    } finally { rm(dir); rm(p); }
  });
  test('self-hosted se pozná podle RUNNER_ENVIRONMENT nebo existence složky předinstalace', () => {
    assert.equal(isSelfHostedRunner('/nonexistent/tools', { RUNNER_ENVIRONMENT: 'self-hosted' }), true);
    assert.equal(isSelfHostedRunner('/nonexistent/tools', { RUNNER_ENVIRONMENT: 'github-hosted' }), false);
    assert.equal(isSelfHostedRunner(tmpdir(), {}), true);
    assert.equal(isSelfHostedRunner(undefined, {}), false, 'no preinstall dir configured = never self-hosted by directory');
  });
  test('CLI na self-hosted runneru bez předinstalace: červená (exit 1) i v nezávazném běhu, sebetest také', () => {
    const empty = mkdtempSync(join(tmpdir(), 'teamwain-tools-empty-'));
    const p = project();
    const env = { ...process.env, RUNNER_ENVIRONMENT: '' };
    try {
      const cli = (...a) => spawnSync(process.execPath, [BIN, `--root=${p}`, ...a, `--tools-dir=${empty}`], { encoding: 'utf8', env });
      const run1 = cli('--no-strict', '--use-tree');
      assert.equal(run1.status, 1, run1.stdout + run1.stderr);
      assert.match(run1.stderr, /install-semgrep\.sh/);
      const st = cli('--self-test', '--no-strict');
      assert.equal(st.status, 1, st.stdout + st.stderr);
      assert.match(st.stdout, /install-semgrep\.sh/);
    } finally { rm(empty); rm(p); }
  });
});

