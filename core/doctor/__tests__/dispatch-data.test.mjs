// T94m (#968): the check of the Dispatcher data is part of `teamwain doctor`, and a project made by `init` is neither reported nor changed by `sync`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runDoctor } from '#core/doctor/run.mjs';
import { runSync } from '#core/init/sync.mjs';
import { patchJson, project } from './helpers.mjs';

const tree = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true }).sort().filter((f) => lstatSync(join(dir, f)).isFile()).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
const found = async (dir) => (await runDoctor({ dir, env: {} })).findings.filter((f) => /^dispatch-(data|pat)/.test(f.id)).map((f) => `${f.level}:${f.id}`);

test('a project without older notations: no finding, `sync` leaves every file as it was', async () => {
  const dir = project();
  const before = tree(dir);
  runSync({ dir });
  assert.deepEqual(tree(dir), before);
  assert.deepEqual(await found(dir), []);
});

test('`teamwain doctor` runs the check', async () => {
  const dir = project();
  patchJson(dir, 'deploy/dispatch.json', (d) => ({ ...d, stateIsue: {} }));
  assert.deepEqual(await found(dir), ['error:dispatch-data']);
});
