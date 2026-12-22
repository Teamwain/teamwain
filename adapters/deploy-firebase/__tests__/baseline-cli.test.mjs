// Fingerprint baseline CLI (T2e3a) - node --test on a synthetic project in a temporary git repo (injected endpoints and build, no firebase/gcloud, no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { loadCodebases } from '../index.mjs';
import { assertSafeRef, makeGit } from '../git/baseline-git.mjs';
import { main as baselineMain } from '../bin/fingerprint-baseline.mjs';
import { main as rebaselineMain } from '../bin/rebaseline.mjs';
import { fingerprintProject } from '../lib/baseline-compare.mjs';
import { computeFingerprints } from '../lib/fingerprint.mjs';
import { loadTypeScript } from '../lib/symbols.mjs';
import { CONFIG, makeProject } from './fixture.mjs';

import { EP, loadEndpoints, cfg, gitProject, ctxOf, hashes, rec, run, scenario, base } from './baseline-fixture.mjs';
void EP; void cfg; void rec;


test('git: ref začínající pomlčkou nebo s .. se odmítne dřív než se zavolá git', () => {
  for (const bad of ['-x', '--upload-pack=touch /tmp/x', '--help', 'a..b', 'a b', '', '-', 'x\ny']) assert.throws(() => assertSafeRef(bad), /not a safe git ref/, JSON.stringify(bad));
  assert.equal(assertSafeRef('deploy/default/2026-10-06-1530'), 'deploy/default/2026-10-06-1530');
  const git = makeGit(gitProject().root);
  assert.throws(() => git.resolveCommit('--help'), /not a safe git ref/);
  // Review of PR #44: sha parameters take only a full sha (no `HEAD:a`, `@{...}`, options).
  for (const bad of ['-x', 'HEAD', 'HEAD:a.txt', 'HEAD@{1}', '--output=/tmp/x']) {
    assert.throws(() => git.showText(bad, 'a'), /not a full commit sha/, bad);
    assert.throws(() => git.changedNames(bad), /not a full commit sha/, bad);
    assert.throws(() => git.withWorktree(bad, () => {}), /not a full commit sha/, bad);
  }
  assert.throws(() => git.showText('a'.repeat(40), '-p'), /not a safe git path/);
});

test('chybějící typescript je chyba, ne tichý průchod', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'no-ts-'));
  const requireFrom = (dir) => (name) => { throw Object.assign(new Error(`Cannot find module '${name}' from ${dir}`), { code: 'MODULE_NOT_FOUND' }); };
  assert.throws(() => loadTypeScript({ root: empty, roots: ['backend'], requireFrom }), /typescript' not found/);
  const p = scenario(() => {});
  const r = await run(baselineMain, base(p, '--symbol-aware'), { loadTs: () => { throw new Error("module 'typescript' not found in the project"); } });
  assert.equal(r.code, 2);
  assert.match(r.err, /typescript/);
});

test('otisk nehashuje soubor mimo projekt (symlink) - .ts se do grafu nedostane, .json je chyba', () => {
  const dir = mkdtempSync(join(tmpdir(), 'outside-'));
  const outsideTs = join(dir, 'ext.ts'); const outsideJson = join(dir, 'data.json');
  writeFileSync(outsideTs, 'export const ext = 1;\n'); writeFileSync(outsideJson, '{"a":1}');
  const root = makeProject({ 'backend/src/fnCallable.ts': "import { ext } from './ext';\nexport const fnCallable = () => ext;\n" });
  symlinkSync(outsideTs, join(root, 'backend/src/ext.ts'));
  const fp = () => computeFingerprints({ repoRoot: root, functionsDir: join(root, 'backend'), endpoints: loadEndpoints() }).fnCallable.hash;
  const first = fp();
  writeFileSync(outsideTs, 'export const ext = 2;\n');
  assert.equal(fp(), first, 'the content outside the project is not hashed');
  const root2 = makeProject({ 'backend/src/fnCallable.ts': "import D from './data.json';\nexport const fnCallable = () => D;\n" });
  symlinkSync(outsideJson, join(root2, 'backend/src/data.json'));
  assert.throws(() => computeFingerprints({ repoRoot: root2, functionsDir: join(root2, 'backend'), endpoints: loadEndpoints() }), /outside the project root/);
  assert.throws(() => loadCodebases({ root: root2, config: parseProjectConfig(cfg) }), /outside the project root/);
});

test('dry-run je výchozí: srovnání jen jen závislostí = baseline-safe, nic se nezapíše', async () => {
  const p = scenario(({ root }) => writeFileSync(join(root, 'backend/package.json'), '{"name":"f","dependencies":{"left-pad":"1"}}'));
  const before = readFileSync(join(p.root, 'deploy/fingerprints/default.json'), 'utf8');
  const r = await run(baselineMain, base(p));
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out);
  assert.equal(j.summary['baseline-safe'], 3);
  assert.equal(j.applied, null);
  assert.equal(readFileSync(join(p.root, 'deploy/fingerprints/default.json'), 'utf8'), before);
  assert.equal(existsSync(join(p.root, 'deploy/fingerprint-log.json')), false);
  assert.equal((await run(baselineMain, base(p, '--check'))).code, 1, '--check: there is something to align');
});

test('--apply zapíše jen soubory z configu uvnitř projektu a --exclude s překlepem nezapíše nic', async () => {
  const p = scenario(({ root }) => writeFileSync(join(root, 'backend/package.json'), '{"name":"f","dependencies":{"left-pad":"1"}}'));
  const typo = await run(baselineMain, base(p, '--apply', '--exclude=nope'));
  assert.equal(typo.code, 2);
  assert.match(typo.err, /typo/);
  assert.equal(existsSync(join(p.root, 'deploy/fingerprint-log.json')), false);
  const r = await run(baselineMain, base(p, '--apply', '--exclude=fnFrozen'));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out).applied, { count: 2, files: ['default'], skipped: ['fnFrozen'] });
  const stored = JSON.parse(readFileSync(join(p.root, 'deploy/fingerprints/default.json'), 'utf8'));
  const now = hashes(p.root);
  assert.equal(stored.functions.fnPublic, now.fnPublic);
  assert.notEqual(stored.functions.fnFrozen, now.fnFrozen, 'the excluded function keeps its old fingerprint');
  const log = JSON.parse(readFileSync(join(p.root, 'deploy/fingerprint-log.json'), 'utf8'));
  assert.equal(log[0].count, 2);
  assert.deepEqual(log[0].excluded, ['fnFrozen']);
  // nothing outside the two configured places was created
  assert.deepEqual(readdirSync(join(p.root, 'deploy')).sort(), ['build-migrated.json', 'fingerprint-log.json', 'fingerprints', 'public-endpoints.json', 'registry.json', 'service-accounts.json']);
});

test('změněný kód v uzávěře = needs-deploy a --apply ho nikdy nezapíše', async () => {
  const p = scenario(({ root }) => writeFileSync(join(root, 'backend/src/util.ts'), 'export const u = 2;\n'));
  const r = await run(baselineMain, base(p, '--apply'));
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out);
  const row = (n) => j.rows.find((x) => x.name === n);
  assert.equal(row('fnPublic').state, 'needs-deploy');
  assert.deepEqual(row('fnPublic').files, ['backend/src/util.ts']);
  assert.equal(row('fnCallable'), undefined, 'a function whose fingerprint did not change is not in the table');
  assert.equal(j.applied.count, 0);
});

test('špinavé vstupy otisku a mělký klon se odmítnou (exit 2)', async () => {
  const p = scenario(() => {});
  writeFileSync(join(p.root, 'backend/src/util.ts'), 'export const u = 3;\n');
  const dirty = await run(baselineMain, base(p));
  assert.equal(dirty.code, 2);
  assert.match(dirty.err, /differ from HEAD/);
  const shallow = await run(baselineMain, base(p), { makeGitFor: (root) => ({ ...makeGit(root), isShallow: () => true }) });
  assert.equal(shallow.code, 2);
  assert.match(shallow.err, /shallow/);
});

test('bez files.fingerprintsDir se srovnání odmítne (fail closed)', async () => {
  const p = scenario(() => {});
  const noDir = { ...cfg, files: { ...cfg.files, fingerprintsDir: undefined } };
  writeFileSync(join(p.root, 'teamwain.config.json'), JSON.stringify(noDir));
  const r = await run(baselineMain, base(p));
  assert.equal(r.code, 2);
  assert.match(r.err, /fingerprintsDir/);
});

test('rebaseline: ref začínající pomlčkou se odmítne, dry-run nic nezapíše, --write zapíše jen soubor z configu', async () => {
  const p = scenario(() => {});
  const argv = ['--config', join(p.root, 'teamwain.config.json'), '--ref', p.a];
  const builds = [];
  mkdirSync(join(p.root, 'backend/node_modules'), { recursive: true });
  const deps = { build: (dir) => builds.push(dir), now: () => '2026-10-28T00:00:00.000Z' };
  assert.equal((await run(rebaselineMain, ['--config', join(p.root, 'teamwain.config.json'), '--ref', '--upload-pack=x'], deps)).code, 2);
  assert.equal((await run(rebaselineMain, ['--config', join(p.root, 'teamwain.config.json'), '--ref', '-x'], deps)).err.includes('not a safe git ref'), true);
  const before = readFileSync(join(p.root, 'deploy/fingerprints/default.json'), 'utf8');
  const dry = await run(rebaselineMain, argv, deps);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /dry-run/);
  assert.equal(readFileSync(join(p.root, 'deploy/fingerprints/default.json'), 'utf8'), before);
  assert.equal(builds.length, 1, 'one build per codebase, in the worktree (not in the project)');
  assert.ok(builds.every((d) => !d.startsWith(join(p.root, 'backend'))));
  const w = await run(rebaselineMain, [...argv, '--write'], deps);
  assert.equal(w.code, 0, w.err);
  const rec2 = JSON.parse(readFileSync(join(p.root, 'deploy/fingerprints/default.json'), 'utf8'));
  assert.equal(rec2.commit, p.a);
  assert.equal(rec2.note, `rebaseline ${p.a}`);
  assert.deepEqual(rec2.functions, hashes(p.root));
  assert.equal(existsSync(join(p.root, 'backend/node_modules')) && !existsSync(join(p.root, 'backend/node_modules/backend')), true);
  assert.equal(makeGit(p.root).run('worktree', 'list').trim().split('\n').length, 1, 'the worktree is cleaned up');
});

test('žádné volání firebase/gcloud/sítě: nové soubory spouští jen git, node a npm', () => {
  const files = ['git/baseline-git.mjs', 'host/endpoints-loader.mjs', 'host/require-from.mjs', 'bin/fingerprint-baseline.mjs', 'bin/rebaseline.mjs', 'lib/baseline-compare.mjs', 'lib/baseline-apply.mjs'];
  const code = (src) => src.replace(/^\s*\/\/.*$/gm, '');
  for (const f of files) {
    const src = code(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
    assert.doesNotMatch(src, /\bfetch\b|['"](node:)?(https?|net|tls|dns|dgram|http2)['"]|\bspawn\(|\bexec\(|\bexecSync\(|WebSocket|undici|firestore/i, f);
    for (const m of src.matchAll(/execFileSync\(([^,)]+)/g)) assert.match(m[1], /^'git'$|process\.execPath|\bnpm\b/, `${f}: ${m[0]}`);
    assert.doesNotMatch(src, new RegExp(`['"\`]\\s*(${['fire', 'base'].join('')}|${['g', 'cloud'].join('')})\\s`), `${f}: no cloud CLI command`);
  }
});
