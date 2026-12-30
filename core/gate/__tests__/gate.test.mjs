// Gate classification (docs|code, areas) and gate status stamps — node --test, no network, sample project from core/fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyFiles, isDocsPath, isSafePath, loadGateRisk, pathsFromApiFiles, selectChecks, validateGateRisk } from '#core/gate/gate-risk.mjs';
import { DOCS_VERIFY_CONTEXT, GATE_CONTEXT, docsVerifyStatusPayload, gateStatusPayload } from '#core/gate/gate-status.mjs';
import { copyProject, FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const CLI = join(import.meta.dirname, '..', 'bin', 'gate-classify.mjs');
const cfg = loadGateRisk(FIXTURE_PROJECT);

test('loadGateRisk reads files.gateRisk of the given project root', () => {
  assert.doesNotThrow(() => validateGateRisk(cfg));
  assert.throws(() => loadGateRisk(join(FIXTURE_PROJECT, 'nope')), /not found/);
});

test('docs-only needs EVERY file to be documentation; anything unclear is code (fail closed)', () => {
  assert.equal(classifyFiles(['docs/a.md', 'README.md'], cfg).kind, 'docs');
  assert.equal(classifyFiles(['docs/a.md', 'src/a.js'], cfg).kind, 'code');
  assert.equal(classifyFiles(['docs/generated-map.md'], cfg).kind, 'code');
  assert.equal(classifyFiles(['docs/../src/a.js'], cfg).kind, 'code');
  assert.equal(classifyFiles([], cfg).kind, 'code');
  assert.equal(isDocsPath('/abs/docs/a.md', cfg), false);
  assert.equal(isSafePath('a/../b'), false);
});

test('pathsFromApiFiles keeps the previous name of a rename', () => {
  assert.deepEqual(pathsFromApiFiles([{ filename: 'docs/b.md', previous_filename: 'src/a.js' }]).sort(), ['docs/b.md', 'src/a.js']);
});

test('selectChecks: area subset, shared path and unknown path run everything', () => {
  const only = selectChecks(['src/a.js'], cfg);
  assert.equal(only.all, false);
  assert.deepEqual(only.areas, ['src']);
  assert.ok(only.checks.includes('lint'));
  assert.equal(selectChecks(['package.json'], cfg).all, true);
  assert.equal(selectChecks(['unknown/x.bin'], cfg).all, true);
});

test('gate status payloads: written only for success/failure, with the stamp source', () => {
  assert.equal(gateStatusPayload({ result: 'cancelled' }), null);
  const p = gateStatusPayload({ result: 'success', kind: 'docs', sha: 'a'.repeat(40) });
  assert.equal(p.state, 'success');
  assert.equal(p.context, GATE_CONTEXT);
  assert.match(p.description, /--docs-only/);
  assert.equal(docsVerifyStatusPayload({}).context, DOCS_VERIFY_CONTEXT);
});

const run = (args, root, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, TEAMWAIN_PROJECT_ROOT: root, GITHUB_OUTPUT: '' } });

test('gate-classify runs against a project in another directory than the code (self-test)', () => {
  const r = run(['--self-test'], copyProject(), tmpdir());
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /self-test/);
});

test('gate-classify --git classifies the diff of a project repo; a broken project config fails closed to code', () => {
  const root = copyProject();
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'new.md'), 'x');
  git('add', '-A'); git('commit', '-q', '-m', 'docs');
  assert.match(run(['--git', 'HEAD~1'], root, root).stdout, /kind=docs/);
  writeFileSync(join(root, 'src.js'), 'x');
  git('add', '-A'); git('commit', '-q', '-m', 'code');
  assert.match(run(['--git', 'HEAD~2'], root, root).stdout, /kind=code/);
  const broken = mkdtempSync(join(tmpdir(), 'teamwain-broken-'));
  assert.match(run(['--git', 'HEAD~1'], broken, tmpdir()).stdout, /kind=code/);
});

test('selectChecks: codeCoupled doc adds the area named by docs.codeCoupledArea (default functions); a project without that area is not forced to all', () => {
  const coupled = cfg.docs.codeCoupled[0];
  const withDefault = selectChecks([coupled], cfg);
  assert.equal(withDefault.all, false);
  assert.deepEqual(withDefault.areas, ['functions', 'docs']);

  const paths = { ...cfg.areas.paths };
  delete paths.functions;
  const noFunctions = { ...cfg, areas: { ...cfg.areas, paths, checks: { 'docs lint': ['docs'], 'unit tests': ['*'] } } };
  const r = selectChecks([coupled], noFunctions);
  // Review of PR #28: a coupled document whose code area cannot be resolved runs everything (fail closed, as upstream).
  assert.equal(r.all, true, 'coupled document without a resolvable code area → all checks');

  const custom = { ...cfg, docs: { ...cfg.docs, codeCoupledArea: 'api' } };
  assert.deepEqual(selectChecks([coupled], custom).areas, ['api', 'docs']);
  assert.equal(selectChecks([coupled], custom).all, false);
});

test('selectChecks: an explicit docs.codeCoupledArea that is not an area is a config error (fail closed, all = true)', () => {
  const coupled = cfg.docs.codeCoupled[0];
  for (const bad of ['nope', 7, null]) {
    const r = selectChecks([coupled], { ...cfg, docs: { ...cfg.docs, codeCoupledArea: bad } });
    assert.equal(r.all, true, String(bad));
    assert.match(r.reasons[0], /codeCoupledArea/);
  }
});
