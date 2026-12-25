// T94q (#1008): doctor compares the approvals only in a taken-over project: a note while merging and deploying are off, an error once one of them is on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manifestText } from '#core/init/manifest.mjs';
import { checkTakeoverApprovals } from '../checks-takeover-approvals.mjs';
import { runDoctor } from '../run.mjs';
import { baseFacts, ids, patchJson, project, writeFile } from './helpers.mjs';

const mine = (list) => list.filter((f) => ['takeover-approvals', 'takeover-frozen-copy'].includes(f.id));
const LIST = (level = 'auto', frozen = []) => ({ schemaVersion: 1, frozen, steps: [['merge-pr', 'auto'], ['merge-risk-b', level], ['merge-workflow-pr', 'approve'], ['ruleset-apply', 'approve']].map(([step, l]) => ({ step, level: l })) });
/** A real project on the disk, taken over with `takeover`. */
async function doctor(takeover, { list, more = (c) => c, files = {} } = {}) {
  const dir = project();
  patchJson(dir, 'teamwain.config.json', (c) => more(takeover ? { ...c, takeover } : c));
  writeFile(dir, '.teamwain/manifest.json', manifestText('v0.5.0', {}, [], {}, Boolean(takeover)));
  if (list !== undefined) writeFile(dir, 'deploy/today.json', typeof list === 'string' ? list : JSON.stringify(list));
  for (const [rel, data] of Object.entries(files)) writeFile(dir, rel, JSON.stringify(data));
  return (await runDoctor({ dir, env: {} })).findings;
}
const updates = (autoMerge) => (c) => ({ ...c, updates: { autoMerge } });
const at = { approvals: 'deploy/today.json' };

test('a project that was not taken over hears nothing, although it locks functions', async () => {
  const locks = (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'firebase' }, files: { ...c.files, functionsRegistry: 'deploy/registry.json' } });
  const files = { 'deploy/registry.json': { functions: [{ name: 'pay', class: 'frozen' }] } };
  assert.deepEqual(mine(await doctor(undefined, { more: locks, files, list: '{' })), []);
  assert.deepEqual(checkTakeoverApprovals(baseFacts()), []);
  assert.deepEqual(ids(mine(await doctor({ parts: [] }, { more: locks, files }))), ['info:takeover-approvals', 'error:takeover-frozen-copy']);
  const locked = (c) => { const f = locks(c); return { ...f, adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', frozen: { dir: 'src/frozen', manifest: 'deploy/f.json', entries: ['src/pay.ts'], srcDir: 'src' } } } }; };
  assert.deepEqual(ids(mine(await doctor({ parts: [] }, { more: locked, files }))), ['info:takeover-approvals']);
});

test('off = a note, merging or deploying on = an error; other parts change nothing', async () => {
  for (const [parts, level] of [[undefined, 'info'], [[], 'info'], [['checks', 'dispatch'], 'info'], [['merge'], 'error'], [['deploy'], 'error']]) {
    for (const [list, name] of [[undefined, 'cannot be read'], ['{', 'cannot be read'], [LIST('approve'), 'merge-risk-b']]) {
      const [f, ...rest] = mine(await doctor({ ...at, ...(parts ? { parts } : {}) }, { list }));
      assert.deepEqual([f.level, rest.length], [level, 0], `${parts} ${name}`);
      assert.match(f.message, new RegExp(name));
    }
  }
});

test('what merges by itself in a real project is an error: the updates and the fingerprints', async () => {
  const [on] = mine(await doctor({ ...at, parts: ['merge'] }, { list: LIST(), more: updates('on') }));
  assert.equal(on.level, 'error');
  assert.match(on.message, /merge-workflow-pr/);
  assert.deepEqual(ids(mine(await doctor({ ...at, parts: ['merge'] }, { list: LIST(), more: updates('off') }))), ['info:takeover-approvals']);
  const deploying = (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'firebase' } });
  for (const level of ['never', 'approve']) {
    const list = LIST();
    list.steps.push({ step: 'merge-records-pr', level });
    const [f] = mine(await doctor({ ...at, parts: ['merge', 'deploy'] }, { list, more: deploying }));
    assert.equal(f.level, 'error');
    assert.match(f.message, /looser than today: merge-records-pr/);
  }
});

test('nothing in the way: a note, also with merging on; facts that were not read block', async () => {
  const [f] = mine(await doctor({ ...at, parts: ['merge'] }, { list: LIST(), more: updates('off') }));
  assert.equal(f.level, 'info');
  assert.doesNotMatch(f.message, /yet|cannot/);
  const taken = (approvals) => baseFacts({ approvals }, (c) => ({ ...c, takeover: { parts: ['merge'] } }));
  for (const unread of [null, undefined, {}]) assert.deepEqual(ids(checkTakeoverApprovals(taken(unread))), ['error:takeover-approvals']);
});
