// T10b0 (#261): `workflows.repoRef` — the caller workflows without the repository name. Without the key the rendering is unchanged for the whole init matrix;
// with `github.repository` the ONLY difference is the `repo:` line of the reusable-workflow calls, and no rendered workflow carries the repository name.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan } from '../plan.mjs';
import { starterConfig } from '../init.mjs';
import { REPO_REFS, repoValue, workflowValues } from '../workflows.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';

const REPO = 'acme/demo';
const EXPR = '${{ github.repository }}';
// the init matrix: every deploy adapter x every sessions adapter with its own workflow x the scheduled Dispatcher x the release timer (no cron)
const MATRIX = ['none', 'firebase', 'command'].flatMap((deploy) => [undefined, 'claude-routines', 'codex', 'agent-cli'].flatMap((sessions) => [undefined, 'actions'].flatMap((dispatch) => [false, true].map((releaseTimer) => ({ deploy, sessions, dispatch, releaseTimer })))));

function render(o, repoRef) {
  // T74f (#875): Prague = the crons of the templates; in another zone a project with `repoRef` keeps the template's crons until its first `sync` (cron-zone.test.mjs)
  const cfg = starterConfig({ repo: REPO, timezone: 'Europe/Prague', ...o, sessionAgent: o.sessions === 'agent-cli' ? 'codex' : undefined });
  cfg.office = { actions: true }; // CH22: without it only a project of the wizard gets `office.yml` (scripts/workflows/__tests__/office.test.mjs)
  if (repoRef !== undefined) cfg.workflows = { ...cfg.workflows, repoRef };
  const plan = buildPlan(parseProjectConfig(cfg), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
  assert.deepEqual([plan.errors, plan.missing], [[], []], JSON.stringify(o));
  return Object.fromEntries(plan.files.map((f) => [f.path, f.text]));
}
const workflowsOf = (files) => Object.entries(files).filter(([p]) => p.startsWith('.github/workflows/'));

describe('workflows.repoRef', () => {
  test('repoValue: absent = the literal repository; github.repository = the expression; anything else throws', () => {
    const config = parseProjectConfig(starterConfig({ repo: REPO, deploy: 'none' }));
    assert.equal(repoValue(config), REPO);
    assert.equal(repoValue({ ...config, workflows: { repoRef: 'github.repository' } }), EXPR);
    assert.throws(() => repoValue({ ...config, workflows: { repoRef: 'github.repository_owner' } }), /workflows\.repoRef: unknown value "github\.repository_owner" \(allowed: github\.repository\)/);
    assert.throws(() => repoValue({ ...config, workflows: { repoRef: 'constructor' } }), /unknown value/, 'no inherited key passes');
    assert.deepEqual(Object.keys(REPO_REFS), ['github.repository']);
    assert.throws(() => workflowValues({ ...config, workflows: { repoRef: '' } }, { ref: 'v1' }), /workflows\.repoRef/);
  });

  test('without repoRef the whole init matrix renders the literal repository in every `repo:` line and no expression', () => {
    for (const o of MATRIX) {
      const wfs = workflowsOf(render(o));
      assert.ok(wfs.length >= 15, JSON.stringify(o));
      for (const [p, text] of wfs) {
        assert.ok(!text.includes(EXPR), `${p}: no expression without repoRef`);
        for (const l of text.split('\n').filter((x) => /^\s+repo: /.test(x))) assert.equal(l.trim(), `repo: ${REPO}`, p);
      }
    }
  });

  test('with repoRef = github.repository the only difference in the whole matrix is `repo:` -> the expression; no rendered workflow names the repository', () => {
    for (const o of MATRIX) {
      const before = render(o);
      const after = render(o, 'github.repository');
      assert.deepEqual(Object.keys(after), Object.keys(before), `${JSON.stringify(o)}: the same files`);
      let changed = 0;
      for (const [p, text] of Object.entries(after)) {
        if (p === 'deploy/ruleset.json') { assert.equal(text.replace('pr-tests / PR testy', 'brana/check-full'), before[p], 'T88d: only the required check differs'); continue; }
        if (!p.startsWith('.github/workflows/')) { assert.equal(text, before[p], `${p}: only workflows change`); continue; }
        assert.ok(!text.includes(REPO), `${p}: no repository name`);
        // T107B: before the first `sync` a project from the template has the schedules of the template, which are in UTC
        const inUtc = (t) => t.replace(/^( +schedule-timezone: ')[^']*'$/gm, "$1UTC'").replace(/^ +timezone: '[^']*'\n/gm, '');
        assert.equal(inUtc(text.replaceAll(`repo: ${EXPR}`, `repo: ${REPO}`)), inUtc(before[p]), `${p}: only the repo line differs`);
        if (text !== before[p]) changed += 1;
      }
      assert.ok(changed >= 15, `${JSON.stringify(o)}: the callers changed (${changed})`);
    }
  });
});
