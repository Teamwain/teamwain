// T18e (#400): the setup creates the label `teamwain:store` (the store-release issue form uses it). OFFLINE: a fake `gh` (fake-gh.mjs), nothing leaves the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSetup } from '../run.mjs';
import { STORE_LABEL, wantedLabels } from '../steps/labels.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const gh = (fake) => ({ exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE });
const run = (dir, fake) => runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: gh(fake) });
/** POST calls that create a label with this name (the body is the JSON of `--input`). */
const creates = (fake, name) => fake.calls.filter((c) => c.args[0] === 'api' && c.args.includes('/repos/acme/demo/labels') && c.args.includes('POST') && JSON.parse(c.input ?? '{}').name === name);

test('wantedLabels: the store label is one of the factory labels (the form issue gets its label)', () => {
  assert.equal(STORE_LABEL, 'teamwain:store');
  assert.ok(wantedLabels(FIXTURE_PROJECT).names.includes('teamwain:store'));
});

test('setup creates teamwain:store once; a second run creates nothing (idempotence)', async () => {
  const f = fakeGithub();
  const r = await run(project(), f);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(creates(f, 'teamwain:store').length, 1, 'created on the first run');
  assert.ok(f.st.labels.includes('teamwain:store'));
  const g = fakeGithub({ labels: f.st.labels });
  await run(project(), g);
  assert.equal(creates(g, 'teamwain:store').length, 0, 'an existing label is never created again');
});

test('an existing teamwain:store (any letter case) is not created again', async () => {
  const f = fakeGithub({ labels: ['Teamwain:Store'] });
  await run(project(), f);
  assert.equal(creates(f, 'teamwain:store').length, 0);
});

test('T69g2: wantedLabels adds teamwain:tick-worker only for dispatch.actions.trigger: worker', async () => {
  const { TICK_WORKER_LABEL } = await import('#core/dispatch/actions-config.mjs');
  assert.equal(TICK_WORKER_LABEL, 'teamwain:tick-worker');
  assert.ok(!wantedLabels(FIXTURE_PROJECT).names.includes(TICK_WORKER_LABEL));
  const dir = join(mkdtempSync(join(tmpdir(), 'teamwain-trig-')), 'p');
  cpSync(FIXTURE_PROJECT, dir, { recursive: true });
  const file = join(dir, 'teamwain.config.json');
  const c = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...c, dispatch: { mode: 'actions', actions: { trigger: 'worker' } } }));
  assert.ok(wantedLabels(dir).names.includes(TICK_WORKER_LABEL));
  writeFileSync(file, JSON.stringify({ ...c, dispatch: { mode: 'manual', actions: { trigger: 'worker' } } }));
  assert.ok(!wantedLabels(dir).names.includes(TICK_WORKER_LABEL), 'trigger worker outside dispatch.mode actions adds no label');
});
