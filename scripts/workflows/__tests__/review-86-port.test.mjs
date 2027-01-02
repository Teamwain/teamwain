// Port fixes from the review of PR #86 (T2g1/T2g2a leftovers found by the T2g2b session): configurable brake label in the captain, token for captain-report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { WF_DIR, read } from './wf-helpers.mjs';

test('port: kapitán čte brzdu podle štítku z dat projektu (brake-label), ne natvrdo platform-brake', () => {
  const wf = read(join(WF_DIR, 'teamwain-lib-captain.yml'));
  assert.match(wf, /brake-label:\n\s+#[^\n]*\n\s+description:[^\n]*\n\s+type: string\n\s+required: true/);
  assert.match(wf, /-f labels="\$BRAKE_LABEL"/);
  assert.doesNotMatch(wf, /labels=platform-brake/);
  assert.match(read(join(WF_DIR, '..', '..', 'templates', 'workflows', 'captain.yml')), /brake-label: '__BRAKE_LABEL__'/);
});

test('port: každý krok captain-report má GH_TOKEN (loadTrainContext ověřuje repo přes API)', () => {
  for (const f of ['teamwain-captain-after.yml', 'teamwain-lib-ship-workflows.yml']) {
    const wf = read(join(WF_DIR, f));
    const steps = wf.split(/\n      - /).filter((s) => /task: captain-report/.test(s));
    assert.ok(steps.length > 0, f);
    for (const s of steps) assert.match(s, /GH_TOKEN: \$\{\{ github\.token \}\}/, f);
  }
});

test('port: strom regate jde do gate-stamp přes env GATE_TREE (ne rozdělený do argv); gate-stamp odmítne strom, který není 40 hex', async () => {
  const wf = read(join(WF_DIR, 'teamwain-lib-ship-workflows.yml'));
  assert.doesNotMatch(wf, /format\('--tree/);
  assert.match(wf, /task: gate-stamp\n          args: --sha \$\{\{ inputs\.sha \}\} --source captain\n/);
  const { spawnSync } = await import('node:child_process');
  const bin = join(WF_DIR, '..', '..', 'core', 'gate', 'bin', 'gate-stamp.mjs');
  const r = spawnSync(process.execPath, [bin, '--sha', 'a'.repeat(40)], { encoding: 'utf8', env: { PATH: process.env.PATH, GATE_RESULT: 'failure', GATE_TREE: 'x --result success' } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /40-hex tree/);
});

// Review PR #89: like gate-run, the classifier takes rules and diff base from the fully qualified ref (a tag `origin/<default>` would shadow it).
test('port: trusted-classify bere pravidla i základ diffu z refs/remotes/origin/<default>', () => {
  const src = read(join(WF_DIR, '..', '..', 'actions', 'trusted-classify', 'action.yml'));
  assert.match(src, /trusted-project --ref "refs\/remotes\/origin\/\$BASE_BRANCH"/);
  assert.match(src, /gate-classify --git "refs\/remotes\/origin\/\$BASE_BRANCH"/);
  assert.doesNotMatch(src, /"origin\/\$BASE_BRANCH"/);
});

// Review PR #90: the flake hunt runs the project's test suite — no GitHub token in that step, and the child filter drops GH_TOKEN/GITHUB_TOKEN too.
test('port: krok lovu nestabilních testů nemá GitHub token; filtr dítěte zahodí i GH_TOKEN', async () => {
  const wf = read(join(WF_DIR, 'teamwain-lib-flake-hunt.yml'));
  const hunt = wf.split(/\n      - /).find((s) => /task: flake-hunt\n(?!\s+args: --check-skip)/.test(s) && /name: Hunt/.test(s));
  assert.ok(hunt, 'hunt step');
  assert.doesNotMatch(hunt, /github\.token|GH_TOKEN/);
  const src = read(join(WF_DIR, '..', '..', 'core', 'train', 'cli', 'flake-hunt.mjs'));
  assert.doesNotMatch(src, /\(\?!\(\?:GH_TOKEN/);
});
