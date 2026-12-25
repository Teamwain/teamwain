// T14d (#318): the profile gate job pattern, and "6 profiles = the same bytes": the profile is read at run time, never an input of the rendering,
// so every profile renders the same workflows (BEGINNER, every PROBES identity). Changing `app.profile` makes `sync` touch the building blocks (T89d2) and nothing else.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { CONFIG_PROFILE_IDS, PROFILE_IDS, appSection } from '#core/profiles/catalog.mjs';
import { BEGINNER, PROBES } from '#core/template/profile.mjs';
import { teamwainSlug } from '#core/template/bootstrap.mjs';
import { neutralWorkflows } from '#core/template/neutral.mjs';
import { BLOCKS_TARGET } from '#core/blocks/blocks.mjs';
import { buildPlan } from '../plan.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { PROFILE_GATE_JOB, PROFILE_ON_IF, PROFILE_VARIABLE, fillWorkflow, profileFastPathIf, profileGateJob, workflowValues } from '../workflows.mjs';
import { cli, tmp, tree } from './helpers.mjs';

const beginnerConfig = (repo, app) => {
  const cfg = starterConfig({ repo, ...BEGINNER });
  if (app) cfg.app = app;
  return parseProjectConfig(cfg);
};
const workflowsOf = (repo, app, teamwainDir = '/srv/pin') => {
  const plan = buildPlan(beginnerConfig(repo, app), { vars: { teamwainDir }, ref: 'v1' });
  assert.deepEqual([plan.errors, plan.missing], [[], []]);
  return Object.fromEntries(plan.files.filter((f) => f.path.startsWith('.github/workflows/')).map((f) => [f.path, f.text]));
};

describe('8 profiles = the same bytes', () => {
  test('BEGINNER: every catalog profile (and no section) renders byte-identical workflows for every probe identity', () => {
    for (const probe of PROBES) {
      const plain = workflowsOf(probe.repo, undefined, probe.teamwainDir);
      assert.ok(Object.keys(plain).length >= 20);
      for (const id of PROFILE_IDS) assert.deepEqual(workflowsOf(probe.repo, appSection(id), probe.teamwainDir), plain, `${probe.repo} / ${id}`);
    }
    assert.equal(PROFILE_IDS.length, 8);
  });

  test('changing app.profile in an installed BEGINNER project: sync touches only the building blocks, nothing else changes', () => {
    const dir = tmp();
    const r = runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ...BEGINNER });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const UNRELATED = ['teamwain.config.json', '.teamwain/manifest.json']; // the test itself changes the config; the manifest records the blocks
    const snapshot = () => Object.fromEntries(tree(dir).filter((p) => !p.startsWith(`${BLOCKS_TARGET}/`) && !UNRELATED.includes(p)).map((p) => [p, readFileSync(join(dir, p), 'utf8')]));
    const before = snapshot();
    const file = join(dir, 'teamwain.config.json');
    const original = JSON.parse(readFileSync(file, 'utf8'));
    for (const id of PROFILE_IDS) {
      writeFileSync(file, `${JSON.stringify({ ...original, app: appSection(id) }, null, 2)}\n`);
      const check = cli('sync', '--dir', dir, '--check');
      const drift = check.lines.slice(0, -1);
      assert.deepEqual(drift.filter((l) => !/^would (create|update|remove): \.teamwain\/blocks\//.test(l)), [], id);
      assert.equal(check.code, drift.length ? 1 : 0, `${id}: ${check.lines.join('\n')}`);
      const s = cli('sync', '--dir', dir);
      assert.equal(s.code, 0, `${id}: ${s.lines.join('\n')}`);
      assert.deepEqual(snapshot(), before, id);
      assert.equal(cli('sync', '--dir', dir, '--check').code, 0, `${id}: nothing left after one sync`);
    }
  });
});

describe('profile gate job pattern', () => {
  // the teamwain repository the caller templates already name (one spelling: the gate uses the same actions as every other caller)
  const slug = teamwainSlug(neutralWorkflows({ language: 'en', ref: 'v1' }).workflows);
  const filled = (ids) => {
    const text = `name: x\non:\n  workflow_dispatch:\npermissions: {}\njobs:\n${profileGateJob(ids, { slug })}  work:\n    needs: ${PROFILE_GATE_JOB}\n    if: \${{ ${PROFILE_ON_IF} }}\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo ok\n`;
    return fillWorkflow(text, workflowValues(beginnerConfig('acme/demo'), { ref: 'v1' }), 'gate');
  };

  test('renders with the usual placeholders only and parses as a workflow', () => {
    const wf = parse(filled(['expo', 'web-auth']));
    const job = wf.jobs[PROFILE_GATE_JOB];
    assert.deepEqual(job.permissions, { contents: 'read' }, 'read only');
    assert.equal(job['runs-on'], 'ubuntu-slim', 'the light runner');
    assert.deepEqual(Object.keys(job.outputs), ['on', 'profile'], 'T14e: the active profile is the second output (app-build picks its job by it)');
    const [checkout, setup, gate] = job.steps;
    assert.match(checkout.uses, /^actions\/checkout@[0-9a-f]{40}$/);
    assert.deepEqual(checkout.with, { 'persist-credentials': false, ref: 'main', 'sparse-checkout': 'teamwain.config.json', 'sparse-checkout-cone-mode': false });
    assert.equal(setup.uses, `${slug}/actions/setup@v1`);
    assert.equal(gate.uses, `${slug}/actions/run-task@v1`);
    assert.deepEqual([gate.id, gate.with], ['gate', { task: 'profile-gate', args: '--for=expo,web-auth' }]);
    assert.equal(wf.jobs.work.needs, PROFILE_GATE_JOB);
    assert.equal(wf.jobs.work.if, "${{ needs.profile.outputs.on == 'true' }}");
  });

  test('the fast path compares whole items of a JSON array (never a substring) and is open when the variable is empty', () => {
    const cond = profileFastPathIf(['web-auth']);
    assert.equal(cond, `vars.${PROFILE_VARIABLE} == '' || contains(fromJSON('["web-auth"]'), vars.${PROFILE_VARIABLE})`);
    assert.match(parse(filled(['web-auth'])).jobs.profile.if, /^\$\{\{ vars\.TEAMWAIN_PROFILE == '' \|\| contains\(fromJSON\('\["web-auth"\]'\), vars\.TEAMWAIN_PROFILE\) \}\}$/);
  });

  test('the pattern is the same for every project: only the ids change it (profile-independent rendering)', () => {
    assert.equal(profileGateJob(['expo'], { slug }), profileGateJob(['expo'], { slug }));
    assert.ok(!/acme|demo/.test(profileGateJob([...CONFIG_PROFILE_IDS], { slug })));
  });

  test('a bad id list is a developer error, never a gate that is silently always off', () => {
    for (const bad of [[], ['unsure'], ['cobol'], ['expo', 'expo'], 'expo', undefined, ["expo'"]]) {
      assert.throws(() => profileGateJob(bad, { slug }), /non-empty list of distinct config profile IDs/, JSON.stringify(bad));
    }
    for (const bad of [undefined, '', 'teamwain', 'a/b/c', 'a/b c', 'a/b\nx']) assert.throws(() => profileGateJob(['expo'], { slug: bad }), /bad teamwain repository/, JSON.stringify(bad));
  });
});
