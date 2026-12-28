// Parity port of <upstream> scripts/lib/__tests__/checkFullCache.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// Adapted: the checks list is project data (deploy/local-checks.json) written per test into a temp project; the real CLI runs against it.
// Not ported here: pre-push gate (PM hook) and the merge-pr.sh simulations (→ T2c4d, merge-pr.sh is not part of this step).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { GATE_ENV_VARS, cleanGateEnv } from '../lib/clean-gate-env.mjs';
import { lookupStamp, pruneStamps, stampDir, writeStamp } from '../lib/check-full-cache.mjs';
import { mergeEnv } from '../run.mjs';
import { loadChecksFile } from '../checks-file.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const CLI = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const CODE = fileURLToPath(new URL('..', import.meta.url));
const PROJECT_FILES = ['teamwain.config.json', 'deploy/local-checks.json'];
const cleanups = [];
after(() => { for (const d of cleanups) rmSync(d, { recursive: true, force: true }); });

const GIT_ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
function sh(cwd, cmd, args, env = {}) {
  return execFileSync(cmd, args, { cwd, env: { ...cleanGateEnv(), ...GIT_ID, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
const git = (cwd, ...a) => sh(cwd, 'git', a);
function commitAll(cwd, msg) { git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '--allow-empty', '-m', msg); }

/** Writes a project whose checks are trivial scripts (count runs into a log file passed through the env). */
function installProject(web, { failFast = false, argvCheck = false, heavy = false } = {}) {
  mkdirSync(join(web, 'scripts'), { recursive: true });
  mkdirSync(join(web, 'deploy'), { recursive: true });
  // The fake checks are FILES; the log path comes through the env (CFC_RUNS_LOG), never embedded in code strings.
  writeFileSync(join(web, 'scripts', 'fake-count.mjs'), "import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.CFC_RUNS_LOG, 'x');\n");
  writeFileSync(join(web, 'scripts', 'fake-fail.mjs'), 'process.exit(1);\n');
  // Passes only when the arguments arrive exactly (with a space and an apostrophe) — a shell would split them.
  writeFileSync(join(web, 'scripts', 'fake-argv.mjs'), `const got = JSON.stringify(process.argv.slice(2));\nif (got !== ${JSON.stringify(JSON.stringify(['a b', "x'y"]))}) { console.error('argv', got); process.exit(1); }\n`);
  writeFileSync(join(web, 'scripts', 'fake-heavy.mjs'), "import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.CFC_HEAVY_LOG, 'h');\n");
  const fast = argvCheck ? ['scripts/fake-argv.mjs', 'a b', "x'y"] : failFast ? ['scripts/fake-fail.mjs'] : ['scripts/fake-count.mjs'];
  const checks = [{ name: 'count', kind: 'fast', argv: ['node', ...fast] }];
  if (heavy) {
    checks.push({ name: 'jest', kind: 'functions-tests', argv: ['node', 'scripts/fake-heavy.mjs'] });
    checks.push({ name: 'rules', kind: 'emulator', argv: ['node', 'scripts/fake-heavy.mjs'] });
  }
  writeFileSync(join(web, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, siblings: { APP: { path: '../app', marker: 'marker.txt' } }, checks }, null, 2));
  writeFileSync(join(web, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main' } }, null, 2));
  writeFileSync(join(web, 'package.json'), JSON.stringify({ name: 'w' }, null, 2));
}

/** base/web (project) + base/app (sibling repo); everything committed and clean. */
function makeWorkspace(opts) {
  const base = mkdtempSync(join(tmpdir(), 'cfc-'));
  cleanups.push(base);
  const web = join(base, 'web');
  const app = join(base, 'app');
  for (const d of [web, app]) { mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); }
  writeFileSync(join(app, 'marker.txt'), 'stub\n');
  commitAll(app, 'app');
  installProject(web, opts);
  commitAll(web, 'web');
  writeFileSync(join(base, 'runs.log'), '');
  writeFileSync(join(base, 'heavy.log'), '');
  // SEC-RAZITKO-HMAC (#1258): the CLI subprocess gets HOME/APPDATA from mkdtemp → the stamp key is never created in the real home.
  const home = join(base, 'home');
  mkdirSync(home, { mode: 0o700 });
  return { base, web, app, home, siblings: { APP: app } };
}

/** Where a subprocess with HOME/APPDATA = ws.home looks for the key (mirrors stampKeyPath) and the options for in-process calls. */
const keyOf = (ws) => (process.platform === 'win32' ? join(ws.home, 'teamwain-check-full', 'stamp.key') : join(ws.home, '.config', 'teamwain-check-full', 'stamp.key'));
const K = (ws) => ({ keyFile: keyOf(ws) });
const homeEnv = (ws) => ({ HOME: ws.home, APPDATA: ws.home, USERPROFILE: ws.home });

const runs = (ws) => readFileSync(join(ws.base, 'runs.log'), 'utf8').length;
const heavyRuns = (ws) => readFileSync(join(ws.base, 'heavy.log'), 'utf8').length;
const envOf = (ws, env = {}) => ({ ...cleanGateEnv(), ...GIT_ID, TEAMWAIN_PROJECT_ROOT: ws.web, CFC_RUNS_LOG: join(ws.base, 'runs.log'), CFC_HEAVY_LOG: join(ws.base, 'heavy.log'), ...homeEnv(ws), ...env });
function full(ws, env = {}, extraArgs = []) {
  const r = spawnSync(process.execPath, [CLI, '--full', ...extraArgs], { cwd: ws.web, env: envOf(ws, env), encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}
const look = (ws, mode) => lookupStamp(ws.web, ws.siblings, mode, PROJECT_FILES, K(ws));

// TRAIN-FAST-1: `--docs-only` skips jest and test:rules, the stamp is separate and a full run is never replaced by it.
describe('check:full --docs-only (TRAIN-FAST-1)', () => {
  test('bez příznaku běží těžké kontroly (jest + test:rules), s ním ne', () => {
    const ws = makeWorkspace({ heavy: true });
    const a = full(ws, { FORCE_FULL: '1' });
    assert.equal(a.code, 0, a.out);
    assert.equal(heavyRuns(ws), 2, 'plná sada musí pustit jest i test:rules');
    const b = full(ws, { FORCE_FULL: '1' }, ['--docs-only']);
    assert.equal(b.code, 0, b.out);
    assert.equal(heavyRuns(ws), 2, '--docs-only nesmí pustit těžké kontroly');
    assert.match(b.out, /PŘESKOČENO/);
    assert.equal(runs(ws), 2, 'rychlé kontroly běží i v docs režimu');
  });

  test('docs běh zapíše razítko <strom>.docs; full ho nevidí, docs ano', () => {
    const ws = makeWorkspace({ heavy: true });
    const r = full(ws, {}, ['--docs-only']);
    assert.equal(r.code, 0, r.out);
    const tree = git(ws.web, 'rev-parse', 'HEAD^{tree}');
    assert.ok(existsSync(join(stampDir(ws.web), `${tree}.docs`)), 'docs razítko chybí');
    assert.ok(!existsSync(join(stampDir(ws.web), tree)), 'plné razítko se z docs běhu zapsat nesmí');
    assert.equal(look(ws, 'docs').hit, true);
    assert.equal(look(ws, 'full').hit, false, 'docs razítko nesmí projít jako plné');
    // --verify-stamp as the merge gate calls it: passes with the flag, not without
    const v = (args) => spawnSync(process.execPath, [CLI, '--verify-stamp', ...args], { cwd: ws.web, env: envOf(ws), encoding: 'utf8' });
    assert.equal(v(['--docs-only']).status, 0);
    assert.equal(v([]).status, 1);
  });

  test('plné razítko stačí i pro docs (je přísnější); docs běh pak nic nespouští', () => {
    const ws = makeWorkspace({ heavy: true });
    assert.equal(full(ws).code, 0);
    assert.equal(look(ws, 'docs').hit, true);
    const before = runs(ws);
    const r = full(ws, {}, ['--docs-only']);
    assert.match(r.out, /už prošel/);
    assert.equal(runs(ws), before);
  });

  test('docs razítko, jehož obsah tvrdí full (podvržený soubor), neprojde', () => {
    const ws = makeWorkspace({ heavy: true });
    full(ws, {}, ['--docs-only']);
    const tree = git(ws.web, 'rev-parse', 'HEAD^{tree}');
    const dir = stampDir(ws.web);
    // an attempt to pass a docs stamp off as a full one: copy the file
    writeFileSync(join(dir, tree), readFileSync(join(dir, `${tree}.docs`)));
    const r = look(ws, 'full');
    assert.equal(r.hit, false);
    assert.match(r.reason, /druhem/);
  });

  test('neznámý druh razítka je chyba / miss', () => {
    const ws = makeWorkspace();
    assert.equal(look(ws, 'nope').hit, false);
    assert.throws(() => writeStamp(ws.web, ws.siblings, new Date(), 'nope', PROJECT_FILES, K(ws)));
  });
});

describe('cache check:full podle stromu', () => {
  test('miss → zápis razítka → hit (sada podruhé neběží) i po prázdném commitu', () => {
    const ws = makeWorkspace();
    const a = full(ws);
    assert.equal(a.code, 0, a.out);
    assert.equal(runs(ws), 1);
    const tree = git(ws.web, 'rev-parse', 'HEAD^{tree}');
    assert.ok(existsSync(join(stampDir(ws.web), tree)), 'razítko chybí');
    const stamp = JSON.parse(readFileSync(join(stampDir(ws.web), tree), 'utf8'));
    assert.deepEqual(Object.keys(stamp).sort(), ['appHead', 'mac', 'mode', 'scripts', 'time', 'tree']);
    assert.equal(stamp.appHead, `APP=${git(ws.app, 'rev-parse', 'HEAD')}`);

    commitAll(ws.web, 'docs-skip'); // empty commit = same tree
    const b = full(ws);
    assert.equal(b.code, 0, b.out);
    assert.match(b.out, new RegExp(`check:full: strom ${tree} už prošel .*, přeskakuji`));
    assert.equal(runs(ws), 1, 'sada neměla běžet znovu');
  });

  test('změna obsahu (jiný strom) cache mine', () => {
    const ws = makeWorkspace();
    full(ws);
    writeFileSync(join(ws.web, 'x.txt'), 'x'); commitAll(ws.web, 'x');
    assert.equal(full(ws).code, 0);
    assert.equal(runs(ws), 2);
  });

  test('změna check skriptů razítko zneplatní (stejný strom)', () => {
    const ws = makeWorkspace();
    full(ws);
    const oldStamp = join(stampDir(ws.web), git(ws.web, 'rev-parse', 'HEAD^{tree}'));
    // the checks list is part of the "script version"
    const f = join(ws.web, 'deploy', 'local-checks.json');
    writeFileSync(f, readFileSync(f, 'utf8') + '\n');
    commitAll(ws.web, 'script');
    const newTree = git(ws.web, 'rev-parse', 'HEAD^{tree}');
    // simulation of "the same tree": rename the old tree's stamp to the new tree
    writeFileSync(join(stampDir(ws.web), newTree), readFileSync(oldStamp));
    const r = look(ws);
    assert.equal(r.hit, false);
    assert.match(r.reason, /check skripty/);
  });

  test('změna HEAD APP repa razítko zneplatní', () => {
    const ws = makeWorkspace();
    full(ws);
    assert.equal(look(ws).hit, true);
    commitAll(ws.app, 'app změna');
    const r = look(ws);
    assert.equal(r.hit, false);
    assert.match(r.reason, /sibling/);
    assert.equal(full(ws).code, 0);
    assert.equal(runs(ws), 2);
  });

  test('FORCE_FULL=1 cache obejde', () => {
    const ws = makeWorkspace();
    full(ws);
    const b = full(ws, { FORCE_FULL: '1' });
    assert.equal(b.code, 0, b.out);
    assert.match(b.out, /FORCE_FULL/);
    assert.equal(runs(ws), 2);
  });

  test('razítka starší než 7 dní se mažou, čerstvá zůstanou', () => {
    const ws = makeWorkspace();
    full(ws);
    const dir = stampDir(ws.web);
    const old = join(dir, 'a'.repeat(40));
    const fresh = join(dir, 'b'.repeat(40));
    writeFileSync(old, '{}'); writeFileSync(fresh, '{}');
    const past = new Date(Date.now() - 8 * 86400_000);
    utimesSync(old, past, past);
    assert.equal(pruneStamps(ws.web), 1);
    assert.ok(!existsSync(old)); assert.ok(existsSync(fresh));
    // a full run prunes on its own too
    writeFileSync(old, '{}'); utimesSync(old, past, past);
    full(ws, { FORCE_FULL: '1' });
    assert.ok(!existsSync(old));
  });

  test('špinavý pracovní strom: razítko se nezapíše a nečte', () => {
    const ws = makeWorkspace();
    writeFileSync(join(ws.web, 'dirty.txt'), 'nekomitnuto');
    assert.equal(full(ws).code, 0);
    assert.ok(!existsSync(stampDir(ws.web)) || readdirSync(stampDir(ws.web)).length === 0);
    rmSync(join(ws.web, 'dirty.txt'));
    full(ws); // clean → writes
    writeFileSync(join(ws.web, 'dirty.txt'), 'x');
    assert.match(look(ws).reason, /není čistý/);
  });

  test('selhání kontroly razítko nezapíše', () => {
    const ws = makeWorkspace({ failFast: true });
    const r = full(ws);
    assert.equal(r.code, 1);
    assert.ok(!existsSync(stampDir(ws.web)) || readdirSync(stampDir(ws.web)).length === 0);
  });

  test('bez APP repa se nikdy nehitne ani nezapíše', () => {
    const ws = makeWorkspace();
    rmSync(ws.app, { recursive: true, force: true });
    assert.equal(full(ws).code, 1);
    assert.equal(lookupStamp(ws.web, { APP: null }, 'full', PROJECT_FILES, K(ws)).hit, false);
  });

  test('GIT_DIR/GIT_WORK_TREE z okolí nesmí přesměrovat zápis do jiného repa', () => {
    const ws = makeWorkspace();
    const decoy = join(ws.base, 'decoy'); mkdirSync(decoy); git(decoy, 'init', '-q', '-b', 'main');
    commitAll(decoy, 'decoy');
    const before = readdirSync(join(decoy, '.git')).sort().join();
    const r = full(ws, { GIT_DIR: join(decoy, '.git'), GIT_WORK_TREE: decoy });
    assert.equal(r.code, 0, r.out);
    assert.equal(readdirSync(join(decoy, '.git')).sort().join(), before, 'decoy repo bylo změněno');
    assert.ok(existsSync(stampDir(ws.web)), 'razítko patří do testovacího repa');
    // the same in-process: writeStamp with a poisoned env
    process.env.GIT_DIR = join(decoy, '.git'); process.env.GIT_WORK_TREE = decoy;
    try { writeStamp(ws.web, ws.siblings, new Date(), 'full', PROJECT_FILES, K(ws)); } finally { delete process.env.GIT_DIR; delete process.env.GIT_WORK_TREE; }
    assert.equal(readdirSync(join(decoy, '.git')).sort().join(), before);
  });
});

describe('local-checks: argumenty kontrol `node`', () => {
  test('dorazí beze změny i s mezerou a apostrofem (node se spouští bez shellu)', () => {
    const ws = makeWorkspace({ argvCheck: true });
    const r = full(ws);
    assert.equal(r.code, 0, r.out);
  });
});

// ── WEB-155 / WEB-146: gate tests must not inherit gate switches from the environment ──
/** Variable names a gate source reads: `process.env.X`, `env.X` and bash `${X:-…}`. */
export function gateEnvReads(source) {
  const names = new Set();
  for (const m of source.matchAll(/\b(?:process\.)?env\.([A-Z][A-Z0-9_]+)\b/g)) names.add(m[1]);
  for (const m of source.matchAll(/\$\{([A-Z][A-Z0-9_]+)[:\-}]/g)) names.add(m[1]);
  return names;
}

// Variables that do not switch the gate (system paths); everything else the gate reads must be in GATE_ENV_VARS.
const NEUTRAL_ENV = new Set(['PATH', 'HOME', 'TEMP', 'TMPDIR', 'CFC_RUNS_LOG', 'GIT_DIR', 'GIT_WORK_TREE', 'GITHUB_STEP_SUMMARY', 'APPDATA']); // APPDATA: system path of the stamp key on Windows (stampKeyPath), switches no gate behaviour; GITHUB_STEP_SUMMARY: output-only (check-retry.mjs flaky summary), switches no gate behaviour

describe('cleanGateEnv: čisté prostředí pro testy brány', () => {
  test('odstraní GIT_* i všechny přepínače brány, ostatní nechá', () => {
    const dirty = { PATH: '/bin', HOME: '/h', GIT_DIR: 'x', git_work_tree: 'y', MYNOMERGE: '1' };
    for (const k of GATE_ENV_VARS) dirty[k] = '1';
    const clean = cleanGateEnv(dirty);
    assert.deepEqual(Object.keys(clean).sort(), ['HOME', 'MYNOMERGE', 'PATH']);
    assert.deepEqual(Object.keys(dirty).filter((k) => GATE_ENV_VARS.includes(k)).sort(), [...GATE_ENV_VARS].sort(), 'vstup se nesmí měnit');
    assert.deepEqual(Object.keys(cleanGitEnv({ GIT_X: '1', A: '2' })), ['A']);
  });

  test('sebetest detektoru: pozná zděděnou proměnnou i bashový tvar a ignoruje cizí text', () => {
    const reads = gateEnvReads('if (process.env.FORCE_FULL === "1") {}\n[ "${NOMERGE:-}" = 1 ]\nconst x = env.FULL_ON_PUSH;\n# komentář bez proměnné');
    assert.deepEqual([...reads].sort(), ['FORCE_FULL', 'FULL_ON_PUSH', 'NOMERGE']);
    assert.equal(gateEnvReads('nic tu není').size, 0);
  });

  test('každá proměnná, kterou čte brána, je v GATE_ENV_VARS (nová proměnná shodí test)', () => {
    const files = readdirSync(CODE, { recursive: true }).filter((f) => f.endsWith('.mjs') && !f.includes('__tests__'));
    assert.ok(files.length >= 8, 'sken by prošel naprázdno');
    for (const rel of files) {
      for (const name of gateEnvReads(readFileSync(join(CODE, rel), 'utf8'))) {
        assert.ok(GATE_ENV_VARS.includes(name) || NEUTRAL_ENV.has(name),
          `${rel} čte ${name}: přidej ho do GATE_ENV_VARS (core/checks/lib/clean-gate-env.mjs), jinak ho testy zdědí z prostředí`);
      }
    }
  });

  describe('s otráveným prostředím procesu (NOMERGE, FORCE_FULL, KEEP_BRANCH, SKIP_FULL, GEN_WEB, FULL_ON_PUSH = 1)', () => {
    const saved = {};
    const poison = () => { for (const k of GATE_ENV_VARS) { saved[k] = process.env[k]; process.env[k] = '1'; } };
    const restore = () => { for (const k of GATE_ENV_VARS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } };

    test('cache check:full: miss → hit se chová stejně jako v čistém prostředí (WEB-146)', () => {
      poison();
      try {
        const ws = makeWorkspace();
        assert.equal(full(ws).code, 0);
        assert.equal(runs(ws), 1);
        assert.equal(full(ws).code, 0);
        assert.equal(runs(ws), 1, 'druhý běh měl být cache hit i při zděděném FORCE_FULL=1');
      } finally { restore(); }
    });
  });
});

describe('local-checks: env jednotlivých kontrol (strop paměti jestu)', () => {
  const APPEND = { NODE_OPTIONS: { append: '--max-old-space-size=3072' } };
  test('mergeEnv slučuje NODE_OPTIONS s existujícím, hodnotu-řetězec přepíše, vstup nemění', () => {
    const base = { NODE_OPTIONS: '--no-warnings', PATH: 'x' };
    const merged = mergeEnv(base, { ...APPEND, FOO: 'bar' });
    assert.equal(merged.NODE_OPTIONS, '--no-warnings --max-old-space-size=3072');
    assert.equal(merged.FOO, 'bar');
    assert.equal(base.NODE_OPTIONS, '--no-warnings');
    assert.equal(mergeEnv({}, { NODE_OPTIONS: { append: '--a' } }).NODE_OPTIONS, '--a');
  });

  test('krok jest nastavuje strop heapu 4 GB a zachová NODE_OPTIONS z prostředí', () => {
    // The fixture project carries the same step shape as the PM list (PM list: scripts/examples/__tests__/local-checks-example.test.mjs).
    for (const root of [FIXTURE_PROJECT]) {
      const jest = loadChecksFile(root).checks.find((c) => c.kind === 'functions-tests');
      assert.equal(mergeEnv({ NODE_OPTIONS: '--x' }, jest.env).NODE_OPTIONS, '--x --max-old-space-size=4096');
      assert.equal(mergeEnv({}, jest.env).NODE_OPTIONS, '--max-old-space-size=4096');
    }
  });
});
