// SEC-RAZITKO-HMAC (#1258) — signed check:full stamp: key creation and safety, forged / replayed stamps are always a miss. Port of the HMAC part of upstream checkFullCache.test.mjs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanGateEnv } from '../lib/clean-gate-env.mjs';
import { loadOrCreateKey, lookupStamp, stampDir, stampKeyPath, stampMac, writeStamp } from '../lib/check-full-cache.mjs';

const CLI = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const posix = process.platform !== 'win32';
const cleanups = [];
after(() => { for (const d of cleanups) rmSync(d, { recursive: true, force: true }); });

const git = (cwd, ...a) => execFileSync('git', a, { cwd, env: { ...cleanGateEnv(), ...ID }, encoding: 'utf8' }).trim();
/** A clean one-commit repo plus a private home with a key path. */
function ws() {
  const base = mkdtempSync(join(tmpdir(), 'hmac-'));
  cleanups.push(base);
  const repo = join(base, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'a.txt'), 'a');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  const home = join(base, 'home');
  mkdirSync(home, { mode: 0o700 });
  return { base, repo, home, keyFile: join(home, 'k', 'stamp.key') };
}
const K = (w) => ({ keyFile: w.keyFile });
const look = (w, mode = 'full') => lookupStamp(w.repo, {}, mode, [], K(w));
const stampPath = (w, mode = 'full') => join(stampDir(w.repo), git(w.repo, 'rev-parse', 'HEAD^{tree}') + (mode === 'docs' ? '.docs' : ''));
const edit = (w, fn, mode = 'full') => { const f = stampPath(w, mode); const s = JSON.parse(readFileSync(f, 'utf8')); fn(s); writeFileSync(f, JSON.stringify(s)); };

describe('podpis razítka', () => {
  test('podepsané razítko → hit; první writeStamp vytvoří klíč 0600 v adresáři 0700', () => {
    const w = ws();
    assert.equal(loadOrCreateKey({ keyFile: w.keyFile, create: false }), null);
    const st = writeStamp(w.repo, {}, new Date(), 'full', [], K(w));
    assert.match(st.mac, /^[0-9a-f]{64}$/);
    assert.equal(look(w).hit, true);
    if (posix) {
      assert.equal(statSync(w.keyFile).mode & 0o777, 0o600);
      assert.equal(statSync(dirname(w.keyFile)).mode & 0o777, 0o700);
    }
  });

  test('razítko bez mac (staré nebo podvržené) → miss „razítko není podepsané“', () => {
    const w = ws();
    writeStamp(w.repo, {}, new Date(), 'full', [], K(w));
    edit(w, (s) => { delete s.mac; });
    assert.deepEqual(look(w), { hit: false, reason: 'razítko není podepsané' });
  });

  test('změněné pole tree / appHead při zachovaném mac → miss „podpis razítka nesedí“', () => {
    for (const field of ['tree', 'appHead']) {
      const w = ws();
      writeStamp(w.repo, {}, new Date(), 'full', [], K(w));
      edit(w, (s) => { s[field] = `${s[field]}x`; });
      assert.deepEqual(look(w), { hit: false, reason: 'podpis razítka nesedí' }, field);
    }
  });

  test('změněné mode při zachovaném mac → miss (docs razítko nevydává za plné)', () => {
    const w = ws();
    writeStamp(w.repo, {}, new Date(), 'docs', [], K(w));
    edit(w, (s) => { s.mode = 'full'; }, 'docs');
    assert.equal(look(w, 'docs').hit, false);
    const f = stampPath(w, 'docs');
    writeFileSync(stampPath(w), readFileSync(f, 'utf8')); // the docs stamp copied under the full name
    assert.equal(look(w, 'full').hit, false);
  });

  test('mac spočtený jiným klíčem → miss', () => {
    const w = ws();
    writeStamp(w.repo, {}, new Date(), 'full', [], K(w));
    edit(w, (s) => { s.mac = stampMac(Buffer.alloc(32, 7), s); });
    assert.deepEqual(look(w), { hit: false, reason: 'podpis razítka nesedí' });
  });

  test('chybějící klíč při čtení → miss a klíč se NEVYTVOŘÍ', () => {
    const w = ws();
    writeStamp(w.repo, {}, new Date(), 'full', [], K(w));
    rmSync(w.keyFile);
    assert.deepEqual(look(w), { hit: false, reason: 'chybí klíč razítka' });
    assert.equal(existsSync(w.keyFile), false);
  });

  test('razítko jiného stromu zkopírované pod jméno tohoto stromu (přehrání) neplatí', () => {
    const w = ws();
    const old = writeStamp(w.repo, {}, new Date(), 'full', [], K(w));
    const oldFile = stampPath(w);
    writeFileSync(join(w.repo, 'b.txt'), 'b');
    git(w.repo, 'add', '-A');
    git(w.repo, 'commit', '-q', '-m', 'second');
    writeFileSync(stampPath(w), readFileSync(oldFile, 'utf8'));
    assert.notEqual(old.tree, git(w.repo, 'rev-parse', 'HEAD^{tree}'));
    assert.equal(look(w).hit, false);
  });
});

describe('bezpečnost klíče (POSIX)', { skip: !posix }, () => {
  const stamped = () => { const w = ws(); writeStamp(w.repo, {}, new Date(), 'full', [], K(w)); return w; };
  const unsafe = (w) => { const r = look(w); assert.equal(r.hit, false); assert.equal(r.reason, 'klíč razítka není bezpečný'); };
  test('soubor klíče 0644', () => { const w = stamped(); chmodSync(w.keyFile, 0o644); unsafe(w); });
  test('adresář klíče 0755', () => { const w = stamped(); chmodSync(dirname(w.keyFile), 0o755); unsafe(w); });
  test('klíč patří jinému uid', () => {
    const w = stamped();
    assert.throws(() => loadOrCreateKey({ keyFile: w.keyFile, ownerUid: process.getuid() + 1 }), /jinému uživateli/);
  });
  test('soubor klíče je symlink (i na platný klíč 0600)', () => {
    const w = stamped();
    const real = `${w.keyFile}.real`;
    writeFileSync(real, readFileSync(w.keyFile)); chmodSync(real, 0o600);
    rmSync(w.keyFile); symlinkSync(real, w.keyFile);
    unsafe(w);
  });
  test('adresář klíče je symlink', () => {
    const w = stamped();
    const dir = dirname(w.keyFile);
    const moved = `${dir}-real`;
    execFileSync('mv', [dir, moved]);
    symlinkSync(moved, dir);
    unsafe(w);
  });
  test('writeStamp s nebezpečným klíčem razítko nezapíše', () => {
    const w = stamped();
    chmodSync(w.keyFile, 0o644);
    assert.throws(() => writeStamp(w.repo, {}, new Date(), 'full', [], K(w)), /klíč razítka není bezpečný/);
  });
});

test('dva souběžné writeStamp bez klíče → oba projdou se stejným klíčem', async () => {
  const w = ws();
  const code = `import { writeStamp } from ${JSON.stringify(new URL('../lib/check-full-cache.mjs', import.meta.url).href)};\nwriteStamp(${JSON.stringify(w.repo)}, {}, new Date(), 'full', [], { keyFile: ${JSON.stringify(w.keyFile)} });`;
  const run = () => new Promise((res) => {
    const p = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...cleanGateEnv(), ...ID }, encoding: 'utf8' });
    res(p.status);
  });
  assert.deepEqual(await Promise.all([run(), run()]), [0, 0]);
  assert.equal(look(w).hit, true);
});

test('check:full v podprocesu: klíč vznikne v HOME podprocesu (ne ve skutečném domově) a druhý běh je hit', () => {
  const w = ws();
  mkdirSync(join(w.repo, 'deploy'));
  writeFileSync(join(w.repo, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main' } }));
  writeFileSync(join(w.repo, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, siblings: {}, checks: [{ name: 'ok', kind: 'fast', argv: ['node', '-e', '0'] }] }));
  git(w.repo, 'add', '-A');
  git(w.repo, 'commit', '-q', '-m', 'project');
  const env = { ...cleanGateEnv(), ...ID, TEAMWAIN_PROJECT_ROOT: w.repo, HOME: w.home, APPDATA: w.home, USERPROFILE: w.home };
  const run = () => spawnSync(process.execPath, [CLI, '--full'], { cwd: w.repo, env, encoding: 'utf8' });
  const a = run();
  assert.equal(a.status, 0, a.stdout + a.stderr);
  const keyFile = process.platform === 'win32' ? join(w.home, 'teamwain-check-full', 'stamp.key') : join(w.home, '.config', 'teamwain-check-full', 'stamp.key');
  assert.equal(existsSync(keyFile), true, 'klíč má vzniknout v HOME podprocesu');
  assert.notEqual(keyFile, stampKeyPath(), 'a ne ve skutečném domově');
  const b = run();
  assert.match(b.stdout + b.stderr, /už prošel/);
});
