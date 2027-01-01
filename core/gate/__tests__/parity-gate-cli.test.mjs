// Parity port of upstream gate-risk.test.mjs: gate-classify CLI against temp git repos, pathsFromPull, mdOnly prefixes; plus c1 additions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checksForAreas, classifyFiles, isDocsPath, loadGateRisk, pathsFromPull, validateGateRisk } from '#core/gate/gate-risk.mjs';
import { copyProject, FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { BASE, cfg, docP, kind, sel } from './parity-helpers.mjs';

const CLI = join(import.meta.dirname, '..', 'bin', 'gate-classify.mjs');
// ── CLI against a temp git repo ─────────────────────────────────────────────────────────────────────────────────
const GIT_ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|GITHUB_|GH_|TEAMWAIN_)/.test(k)));
function repoWith(changes) {
  const d = mkdtempSync(join(tmpdir(), 'gate-risk-'));
  const g = (...a) => execFileSync('git', a, { cwd: d, env: { ...cleanEnv(), ...GIT_ID }, encoding: 'utf8' });
  g('init', '-q', '-b', BASE);
  mkdirSync(join(d, 'docs')); mkdirSync(join(d, 'src'));
  writeFileSync(join(d, 'docs', 'a.md'), 'a'); writeFileSync(join(d, 'src', 'x.ts'), 'x');
  g('add', '-A'); g('commit', '-q', '-m', 'base');
  g('checkout', '-q', '-b', 'pr');
  changes(d, g);
  g('add', '-A'); g('commit', '-q', '-m', 'pr');
  return { d, g };
}
function cli(args, cwd, extraEnv = {}, root = FIXTURE_PROJECT) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: root, ...extraEnv }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, kind: /^kind=(\w+)$/m.exec(r.stdout)?.[1] };
}

test('CLI --git: jen docs → docs; přidaný kód → code; přejmenování kódu do docs → code', () => {
  const a = repoWith((d) => { writeFileSync(join(d, 'docs', 'b.md'), 'b'); writeFileSync(join(d, 'docs', 'a.md'), 'a2'); });
  assert.equal(cli(['--git', BASE], a.d).kind, 'docs');
  const b = repoWith((d) => { writeFileSync(join(d, 'docs', 'b.md'), 'b'); writeFileSync(join(d, 'src', 'y.ts'), 'y'); });
  assert.equal(cli(['--git', BASE], b.d).kind, 'code');
  const c = repoWith((d, g) => { g('mv', 'src/x.ts', docP('x.md')); });
  assert.equal(cli(['--git', BASE], c.d).kind, 'code', 'původní cesta src/x.ts je kód');
  for (const x of [a, b, c]) rmSync(x.d, { recursive: true, force: true });
});

test('CLI fail closed: neexistující základ, prázdný diff, chybějící --pr token → code, exit 0', () => {
  const a = repoWith((d) => { writeFileSync(join(d, 'docs', 'b.md'), 'b'); });
  const bad = cli(['--git', 'neexistuje'], a.d);
  assert.deepEqual([bad.code, bad.kind], [0, 'code']);
  const empty = cli(['--git', 'pr'], a.d); // pr...HEAD = no change
  assert.deepEqual([empty.code, empty.kind], [0, 'code']);
  const noToken = cli(['--pr', '5'], a.d, {});
  assert.deepEqual([noToken.code, noToken.kind], [0, 'code']);
  const badPr = cli(['--pr', 'abc'], a.d, { GH_TOKEN: 'x', GITHUB_REPOSITORY: 'o/r' });
  assert.deepEqual([badPr.code, badPr.kind], [0, 'code']);
  rmSync(a.d, { recursive: true, force: true });
});

test('CLI bez režimu je chyba použití (exit 2), --self-test projde', () => {
  assert.equal(cli([], tmpdir()).code, 2);
  assert.equal(cli(['--self-test'], tmpdir()).code, 0);
});

test('.claude/rules/*.md je docs (jen .md); skills, routines, hooks i jiné soubory v rules zůstávají kód', () => {
  assert.equal(kind(['.claude/rules/cs.md', '.claude/rules/sub/a.md']), 'docs');
  assert.deepEqual(sel(['.claude/rules/cs.md']), { all: false, areas: ['docs'], checks: checksForAreas(cfg, ['docs']), reasons: ['oblasti: docs'] });
  for (const f of ['.claude/rules/a.json', '.claude/rules/a.sh', '.claude/rules/a.MD', '.claude/rules/LICENSE', '.claude/skills/deploy/SKILL.md', '.claude/routines/ship.md', '.claude/hooks/pre.sh', '.claude/settings.json', '.claude/rulesX/a.md', 'x/.claude/rules/a.md']) {
    assert.equal(kind([f]), 'code', f);
  }
  assert.equal(kind(['.claude/rules/../skills/a.md']), 'code');
  assert.throws(() => validateGateRisk({ docs: { ...cfg.docs, mdOnlyPrefixes: ['.claude/rules'] } }), /musí končit/);
});

test('CLI --github-output zapíše kind a reason', () => {
  const a = repoWith((d) => { writeFileSync(join(d, 'docs', 'b.md'), 'b'); });
  const out = join(a.d, 'gh-out');
  const r = cli(['--git', BASE, '--github-output'], a.d, { GITHUB_OUTPUT: out });
  assert.equal(r.kind, 'docs');
  const text = readFileSync(out, 'utf8');
  assert.match(text, /^kind=docs$/m);
  assert.match(text, /^reason=.+$/m);
  rmSync(a.d, { recursive: true, force: true });
});

test('pathsFromPull: hlavička, strop 3000 a počet souborů — každé porušení vyhodí chybu (= code)', () => {
  const files = [{ filename: docP('a.md') }];
  assert.deepEqual(pathsFromPull({ head: { sha: 'a' }, changed_files: 1 }, files, 'a'), [docP('a.md')]);
  assert.throws(() => pathsFromPull({ head: { sha: 'b' }, changed_files: 1 }, files, 'a'), /hlavička/);
  assert.throws(() => pathsFromPull({ head: { sha: 'a' }, changed_files: 3000 }, files, 'a'), /neúplný/);
  assert.throws(() => pathsFromPull({ head: { sha: 'a' }, changed_files: 2 }, files, 'a'), /vrátilo/);
  assert.throws(() => pathsFromPull({ head: { sha: 'a' } }, files, 'a'), /neúplný/);
  assert.throws(() => pathsFromPull({ head: { sha: 'a' }, changed_files: 1 }, null, 'a'), /vrátilo/);
  assert.deepEqual(pathsFromPull({ head: { sha: 'a' }, changed_files: 1 }, files), [docP('a.md')], 'bez --sha se hlavička neporovnává');
});

test('CLI --github-output zapíše i areas a all; stdout beze změny', () => {
  const a = repoWith((d) => { writeFileSync(join(d, 'docs', 'b.md'), 'b'); });
  const out = join(a.d, 'gh-out');
  const r = cli(['--git', BASE, '--github-output'], a.d, { GITHUB_OUTPUT: out });
  assert.deepEqual(r.out.trim().split('\n').map((l) => l.split('=')[0]), ['kind', '📄 třída PR: docs — všech 1 souborů je čistá dokumentace'.split('=')[0]]);
  const text = readFileSync(out, 'utf8');
  assert.match(text, /^areas=docs$/m);
  assert.match(text, /^all=false$/m);
  // 'misc/' is in no area of the fixture (upstream: src/, which is unknown there) -> full gate
  const b = repoWith((d) => { mkdirSync(join(d, 'misc')); writeFileSync(join(d, 'misc', 'y.ts'), 'y'); });
  const out2 = join(b.d, 'gh-out');
  cli(['--git', BASE, '--github-output'], b.d, { GITHUB_OUTPUT: out2 });
  const text2 = readFileSync(out2, 'utf8');
  assert.match(text2, /^kind=code$/m);
  assert.match(text2, /^areas=$/m);
  assert.match(text2, /^all=true$/m);
  const out3 = join(b.d, 'gh-out3');
  cli(['--git', 'neexistuje', '--github-output'], b.d, { GITHUB_OUTPUT: out3 });
  assert.match(readFileSync(out3, 'utf8'), /^all=true$/m);
  for (const x of [a, b]) rmSync(x.d, { recursive: true, force: true });
});

// ── c1 changes (not in upstream) ────────────────────────────────────────────────────────────────────────────────
test('c1: loadGateRisk(root) reads the given project; a custom project config (other branch/docs prefix) drives the CLI via TEAMWAIN_PROJECT_ROOT', () => {
  const root = copyProject();
  const file = join(root, 'deploy', 'gate-risk.json');
  const c = JSON.parse(readFileSync(file, 'utf8'));
  c.docs.prefixes = ['manual/']; c.docs.codeCoupled = [];
  writeFileSync(file, JSON.stringify(c));
  assert.equal(classifyFiles(['manual/a.md'], loadGateRisk(root)).kind, 'docs');
  assert.equal(classifyFiles(['manual/a.md'], cfg).kind, 'code');
  const a = repoWith((d) => { mkdirSync(join(d, 'manual')); writeFileSync(join(d, 'manual', 'b.md'), 'b'); });
  assert.equal(cli(['--git', BASE], a.d, {}, root).kind, 'docs');
  assert.equal(cli(['--git', BASE], a.d).kind, 'code', 'fixture project does not know manual/');
  rmSync(a.d, { recursive: true, force: true });
});

test('c1: a base branch other than master (trunk) works through --git', () => {
  const d = mkdtempSync(join(tmpdir(), 'gate-trunk-'));
  const g = (...a) => execFileSync('git', a, { cwd: d, env: { ...cleanEnv(), ...GIT_ID }, encoding: 'utf8' });
  g('init', '-q', '-b', 'trunk'); mkdirSync(join(d, 'docs')); writeFileSync(join(d, 'docs', 'a.md'), 'a');
  g('add', '-A'); g('commit', '-q', '-m', 'base'); g('checkout', '-q', '-b', 'pr');
  writeFileSync(join(d, 'docs', 'b.md'), 'b'); g('add', '-A'); g('commit', '-q', '-m', 'pr');
  assert.equal(cli(['--git', 'trunk'], d).kind, 'docs');
  assert.equal(cli(['--git', 'master'], d).kind, 'code', 'missing master base fails closed');
  rmSync(d, { recursive: true, force: true });
});

test('c1: isDocsPath honours the cfg param, not module state', () => {
  assert.equal(isDocsPath('manual/a.md', { docs: { ...cfg.docs, prefixes: ['manual/'] } }), true);
  assert.equal(isDocsPath('manual/a.md', cfg), false);
});
