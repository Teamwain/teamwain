// T94q (#1008): `takeover plan --approvals` over projects in temporary folders, and the words of the comparison in every language. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '#bin/commands/takeover.mjs';
import { protectedPathsOf } from '#core/config/index.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { runInit } from '#core/init/init.mjs';
import { listFiles } from '#core/template/adopt.mjs';
import { approvalLines } from '../approvals-report.mjs';
import { installedApprovals } from '../approvals-disk.mjs';

const dirs = [];
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const fresh = (files = {}) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't94q-')));
  dirs.push(d);
  for (const [rel, data] of Object.entries(files)) { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), typeof data === 'string' ? data : JSON.stringify(data)); }
  return d;
};
const run = async (...argv) => { const out = []; const code = await main(argv, { env: {}, write: (s) => out.push(s) }); return { code, text: out.join('\n') }; };
const planOf = async (d, ...argv) => { const r = await run('plan', '--dir', d, '--json', ...argv); assert.equal(r.code, 0, r.text); return JSON.parse(r.text).approvals; };
const APP = { 'package.json': { name: 'w', scripts: { test: 't' } }, 'package-lock.json': '{}' };
const list = (levels, frozen = []) => ({ schemaVersion: 1, steps: Object.entries(levels).map(([step, level]) => ({ step, level })), frozen });
/** What an installation without deploying does. */
const TODAY = { 'merge-pr': 'auto', 'merge-risk-b': 'auto', 'merge-workflow-pr': 'approve', 'ruleset-apply': 'approve' };
/** A new installation also has `updates.autoMerge: "on"`: the pull request with the updates of the workflows merges by itself. */
const INSTALLED = { ...TODAY, 'merge-workflow-pr': 'auto' };

test('the plan compares the list with the settings it proposes and writes nothing', async () => {
  const d = fresh(APP);
  const file = join(fresh({ 'list.json': list(TODAY) }), 'list.json');
  assert.deepEqual((await planOf(d, '--approvals', file)).blockers, []);
  writeFileSync(file, JSON.stringify(list({ ...TODAY, 'merge-risk-b': 'approve', 'my-step': 'approve' }, ['pay'])));
  assert.deepEqual((await planOf(d, '--approvals', file)).blockers, [{ code: 'looser', items: ['merge-risk-b'] }, { code: 'unknown', items: ['my-step'] }, { code: 'frozen', items: ['pay'] }]);
  assert.deepEqual(listFiles(d).sort(), Object.keys(APP).sort());
});

test('a plan without deploying says that nobody judged it, in every language; an installed project has its own answer', async () => {
  const file = join(fresh({ 'list.json': list(TODAY) }), 'list.json');
  const own = join(fresh({ 'list.json': list(INSTALLED) }), 'list.json');
  const installed = fresh();
  assert.equal(runInit({ dir: installed, repo: 'acme/demo', deploy: 'none' }).code, 0);
  const d = fresh(APP);
  assert.equal((await planOf(d, '--approvals', file)).deployOpen, true);
  assert.equal('deployOpen' in await planOf(installed, '--approvals', own), false);
  for (const [lang, open, all] of [['cs', /Nasazování zatím nikdo neposoudil/, /Schvalování: Teamwain/], ['en', /Deploying has not been judged/, /Approvals: Teamwain/], ['de', /Bereitstellen hat noch niemand beurteilt/, /Freigaben: Teamwain/]]) {
    const before = (await run('plan', '--dir', d, '--approvals', file, '--language', lang)).text;
    assert.match(before, open);
    assert.doesNotMatch(before, all, 'not said of deploying too');
    const after = (await run('plan', '--dir', installed, '--approvals', own, '--language', lang)).text;
    assert.match(after, all);
    assert.doesNotMatch(after, open);
    assert.match((await run('plan', '--dir', d, '--language', lang)).text, open, 'also when something blocks');
  }
});

test('no list and a list that cannot be read are two different reasons, both block', async () => {
  const d = fresh(APP);
  const code = async (...argv) => (await planOf(d, ...argv)).blockers.map((b) => b.code);
  assert.deepEqual(await code(), ['noList']);
  assert.deepEqual(await code('--approvals', join(d, 'nothing.json')), ['brokenList']);
  assert.equal((await run('remove', '--dir', d, '--approvals', 'x')).code, 2);
});

test('an installed project: its own data count, a link or a repeated key does not', async () => {
  const d = fresh();
  assert.equal(runInit({ dir: d, repo: 'acme/demo', deploy: 'none' }).code, 0);
  const file = join(fresh({ 'list.json': list(INSTALLED) }), 'list.json');
  assert.deepEqual((await planOf(d, '--approvals', file)).blockers, []);
  const tiers = join(d, 'deploy/approval-tiers.json');
  writeFileSync(tiers, '{"schemaVersion":1,"C":{"merge-pr":""},"C":{},"A":{"merge-pr":""},"B":{"merge-workflow-pr":"","ruleset-apply":""}}');
  assert.deepEqual((await planOf(d, '--approvals', file)).blockers, [{ code: 'unknown', items: ['merge-risk-b', 'merge-workflow-pr', 'ruleset-apply'] }]);
  rmSync(tiers);
  assert.equal((await planOf(d, '--approvals', file)).blockers[0].code, 'unknown');
  const config = { adapters: { deploy: 'none' }, files: {}, takeover: { approvals: 'deploy/today.json' } };
  symlinkSync(file, join(d, 'deploy/today.json'));
  assert.equal(installedApprovals(d, config).blockers[0].code, 'brokenList');
  assert.equal(installedApprovals(d, { ...config, takeover: {} }).blockers[0].code, 'noList');
});

test('every text exists in every language and names every step', async () => {
  resetMissing();
  const steps = ['same', 'stricter', 'looser'].map((result) => ({ step: `s-${result}`, project: 'approve', teamwain: 'auto', result }));
  for (const why of ['notListed', 'notHere', 'level', 'teamwainLevel']) steps.push({ step: `s-${why.toLowerCase()}`, project: null, teamwain: 'never', result: 'unknown', why });
  const blockers = ['noList', 'brokenList', 'noTeamwain', 'looser', 'unknown', 'noFrozenList', 'frozen', 'frozenUnknown'].map((code) => ({ code, items: Array.from({ length: 9 }, (_, i) => `item-${i}`) }));
  const comparison = { list: 'ok', steps, frozen: ['same', 'looser', 'unknown'].map((result) => ({ name: `f${result}`, result })) };
  for (const lang of LANGUAGES) {
    const text = approvalLines({ comparison, blockers }, lang).join('\n');
    for (const s of steps) assert.ok(text.includes(s.step), s.step);
    assert.ok(text.includes('item-8'), 'nothing is cut off');
    assert.doesNotMatch(text, /undefined|\{[a-z]+\}|approvals\./);
    assert.notEqual(approvalLines({ comparison, blockers: [] }, lang).at(-1), '');
  }
  assert.deepEqual(missingKeys(), []);
});

test('the list is a protected file: a change of it needs the review of risk B', () => {
  const config = { files: {}, takeover: { approvals: 'deploy/today.json' } };
  assert.ok(protectedPathsOf(config).includes('deploy/today.json'));
  assert.deepEqual(protectedPathsOf({ files: {}, takeover: {} }), protectedPathsOf({ files: {} }));
});
