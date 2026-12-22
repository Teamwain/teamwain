// T2i: `teamwain init` — what it writes, that it never overwrites, dry run, the `firebase` adapter, no project facts, no placeholder left.
const PKG_VERSION = JSON.parse((await import('node:fs')).readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseProjectConfig } from '#core/config/index.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';
import { ROOT } from '../../templates/__tests__/sample.mjs';

const repoFile = (...p) => pathToFileURL(join(ROOT, ...p)).href;
const { loadPatterns } = await import(repoFile('scripts', 'coupling', 'coupling-check.mjs'));
// names of the source project, assembled from fragments so this file stays free of them
const EXTRA = [new RegExp('part' + 'ner', 'i'), /mood\s?al/i, /velín/i, new RegExp('pm-' + 'arm64'), new RegExp('aif' + '-server'), /\bPM\b/];

describe('init', () => {
  test('writes config, vars, routines, rules, hook, settings, workflows and the manifest; no placeholder and no project fact is left', () => {
    const dir = tmp();
    const r = initIn(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    const files = tree(dir);
    for (const f of ['teamwain.config.json', 'teamwain.templates.json', '.teamwain/manifest.json', '.claude/settings.json', '.claude/hooks/session-start.sh', '.claude/routines/recenzent.md', '.claude/rules/brana-git.md', '.github/workflows/pr-tests.yml']) assert.ok(files.includes(f), f);
    assert.equal(files.filter((f) => f.startsWith('.claude/routines/')).length, 10);
    assert.ok(!files.includes('.claude/rules/deploy-firebase.md'), 'no rule of the adapter without it');
    for (const f of ['security-probe', 'fingerprints-check', 'deploy-functions']) assert.ok(!files.some((x) => x.endsWith(`${f}.yml`)), f);
    const { cats } = loadPatterns();
    for (const f of files.filter((x) => x !== '.teamwain/manifest.json')) {
      const text = read(dir, f);
      assert.doesNotMatch(text.replaceAll('${{', ''), /\{\{/, `${f}: {{ left`);
      assert.doesNotMatch(text, /__[A-Z][A-Z0-9_]*__/, `${f}: __PLACEHOLDER__ left`);
      text.split('\n').forEach((line, i) => {
        // the caller workflows point at teamwain itself and pass the generic notify-chat input of its reusable workflows (not a channel fact)
        const l = line.replaceAll('teamwain/teamwain/', '').replaceAll('NOTIFY_CHAT' + '_ID', '');
        for (const [cat, rs] of Object.entries(cats)) assert.ok(!rs.some((x) => x.test(l)), `${f}:${i + 1} [${cat}]`);
        assert.ok(!EXTRA.some((x) => x.test(l)), `${f}:${i + 1} [extra]`);
      });
    }
    assert.match(read(dir, '.github/workflows/teamwain-captain.yml'), new RegExp(`teamwain-lib-captain\\.yml@v${PKG_VERSION.replace(/\./g, '\\.')}`));
    assert.match(read(dir, '.claude/routines/recenzent.md'), /acme\/demo/);
    assert.ok(statSync(join(dir, '.claude/hooks/session-start.sh')).mode & 0o100, 'the hook stays executable');
  });
  test('the written config is short, valid, holds no secret value and names env / secrets only', () => {
    const dir = tmp();
    initIn(dir);
    const raw = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.deepEqual(raw.trust.actors, ['acme']);
    assert.equal(raw.project.repo, 'acme/demo');
    parseProjectConfig(raw); // valid
    assert.doesNotMatch(read(dir, 'teamwain.config.json'), /ghp_|-----BEGIN|AKIA|xox[bp]-/);
    assert.deepEqual(JSON.parse(read(dir, 'teamwain.templates.json')), { schemaVersion: 1, vars: { teamwainDir: '/srv/pin', 'files.reviewChecklist': 'REVIEW.md' } });
  });
  test('never overwrites: an existing file = conflict, exit 1, NOTHING is written', () => {
    const dir = tmp();
    mkdirSync(join(dir, '.claude'));
    writeFileSync(join(dir, '.claude/settings.json'), '{"mine":true}');
    const r = initIn(dir);
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), /conflict: \.claude\/settings\.json/);
    assert.deepEqual(tree(dir), ['.claude/settings.json']);
    assert.equal(read(dir, '.claude/settings.json'), '{"mine":true}');
    const again = tmp();
    assert.equal(initIn(again).code, 0);
    assert.equal(initIn(again).code, 1, 'a second init conflicts');
  });
  test('--dry-run only lists the plan', () => {
    const dir = tmp();
    const r = initIn(dir, '--dry-run');
    assert.equal(r.code, 0);
    assert.match(r.lines.join('\n'), /would create \.claude\/routines\/opravar\.md/);
    assert.deepEqual(tree(dir), []);
  });
  test('the `firebase` adapter adds its rule and workflows, with placeholder values to edit', () => {
    const dir = tmp();
    const r = initIn(dir, '--adapter-deploy', 'firebase');
    assert.equal(r.code, 0, r.lines.join('\n'));
    const files = tree(dir);
    for (const f of ['.claude/rules/deploy-firebase.md', '.github/workflows/security-probe.yml', '.github/workflows/fingerprints-check.yml', '.github/workflows/deploy-functions.yml']) assert.ok(files.includes(f), f);
    assert.match(read(dir, '.github/workflows/deploy-functions.yml'), /my-firebase-project/);
    assert.match(r.lines.join('\n'), /PLACEHOLDER/);
    assert.equal(JSON.parse(read(dir, 'teamwain.config.json')).adapters.deploy, 'firebase');
  });
  test('bad input: missing --repo, unknown adapter, missing directory, odd repo -> exit 2 and nothing written', () => {
    const dir = tmp();
    assert.equal(cli('init', '--dir', dir).code, 2);
    assert.equal(initIn(dir, '--adapter-deploy', 'aws').code, 2);
    assert.equal(cli('init', '--repo', 'acme/demo', '--dir', join(dir, 'nope')).code, 2);
    assert.equal(cli('init', '--repo', 'no slash', '--dir', dir).code, 2);
    assert.deepEqual(tree(dir), []);
  });
  test('--ref and --teamwain-dir are used', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--ref', 'a'.repeat(40), '--teamwain-dir', '/srv/pin').code, 0);
    assert.match(read(dir, '.github/workflows/teamwain-window.yml'), /@a{40}/);
    assert.match(read(dir, '.claude/routines/opravar.md'), /\/srv\/pin\/core\//);
    assert.ok(existsSync(join(dir, '.teamwain/manifest.json')));
  });
});

test('T4f: the deploy adapter starter names the two new approval environments and the config schema accepts them', async () => {
  const { starterConfig } = await import('../init.mjs');
  const { parseProjectConfig } = await import('#core/config/index.mjs');
  const { loadSchema } = await import('#core/config/index.mjs');
  const cfg = starterConfig({ repo: 'acme/demo', deploy: 'firebase' });
  assert.equal(cfg.workflows.adminFnApprovalEnvironment, 'admin-deploy');
  assert.equal(cfg.workflows.manualGateApprovalEnvironment, 'manual-gate');
  assert.ok(parseProjectConfig(cfg, loadSchema()));
});
