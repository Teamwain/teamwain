// T94q (#1008): the approvals of a project against the ones of Teamwain. What cannot be told is never "the same" and always blocks. Pure, no disk but the library workflows.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { MAX_FILE_BYTES } from '#core/security/secrets.mjs';
import { DEPLOY_STEPS, frozenOf, teamwainApprovals } from '../approval-steps.mjs';
import { LEVELS, approvalBlockers, compareApprovals, hasRepeatedKey, readApprovals } from '../approvals.mjs';

const list = (levels, frozen = []) => ({ schemaVersion: 1, steps: Object.entries(levels).map(([step, level]) => ({ step, level })), frozen });
const compare = (project, teamwain, a = [], b = []) => compareApprovals({ project: list(project, a), teamwain: list(teamwain, b) });
const resultOf = (c, step) => c.steps.find((s) => s.step === step)?.result;
const codes = (c) => approvalBlockers(c).map((b) => b.code);
/** Nothing is called the same or stricter, and something blocks. */
const doubted = (c, message) => {
  assert.ok(c.steps.every((s) => s.result === 'unknown'), message);
  assert.ok(approvalBlockers(c).length, message);
};

describe('comparing', () => {
  test('every pair of levels: the same, stricter or looser than today', () => {
    const expected = { auto: ['same', 'stricter', 'stricter'], approve: ['looser', 'same', 'stricter'], never: ['looser', 'looser', 'same'] };
    for (const today of LEVELS) LEVELS.forEach((ours, i) => {
      const c = compare({ a: today }, { a: ours });
      assert.equal(resultOf(c, 'a'), expected[today][i], `${today} -> ${ours}`);
      assert.deepEqual(codes(c), expected[today][i] === 'looser' ? ['looser'] : []);
    });
  });

  test('a step only one side knows cannot be told', () => {
    const c = compare({ a: 'auto', mine: 'auto' }, { a: 'auto', ours: 'never' });
    assert.deepEqual(c.steps.map((s) => [s.step, s.result, s.why]), [['a', 'same', undefined], ['mine', 'unknown', 'notHere'], ['ours', 'unknown', 'notListed']]);
    assert.deepEqual(approvalBlockers(c), [{ code: 'unknown', items: ['mine', 'ours'] }]);
  });

  test('an unknown level, an unknown key or a step written twice cannot be told, on either side', () => {
    const odd = [[{ step: 'a', level: 'Auto' }], [{ step: 'a', level: 'A' }], [{ step: 'a' }], [{ step: 'a', level: 'auto', unless: 'friday' }], [{ step: 'a', level: 'auto' }, { step: 'a', level: 'auto' }],
      [{ step: 'a', level: 'never' }, { step: 'a', level: 'auto' }, { step: 'a', level: 'auto' }], [{ step: 'a', level: 'constructor' }]];
    for (const steps of odd) for (const [project, teamwain] of [[{ steps, frozen: [] }, list({ a: 'auto' })], [list({ a: 'auto' }), { steps, frozen: [] }]]) {
      const c = compareApprovals({ project, teamwain });
      doubted(c, JSON.stringify(steps));
      assert.deepEqual(approvalBlockers(c), [{ code: 'unknown', items: ['a'] }]);
    }
  });

  test('locked functions: every one of today must be locked in Teamwain', () => {
    const c = compare({ a: 'auto' }, { a: 'auto' }, ['pay', 'send'], ['pay', 'more']);
    assert.deepEqual(c.frozen, [{ name: 'pay', result: 'same' }, { name: 'send', result: 'looser' }]);
    assert.deepEqual(approvalBlockers(c), [{ code: 'frozen', items: ['send'] }]);
    const unread = compareApprovals({ project: list({ a: 'auto' }, ['pay']), teamwain: { steps: [{ step: 'a', level: 'auto' }] } });
    assert.deepEqual(approvalBlockers(unread), [{ code: 'frozenUnknown', items: ['pay'] }]);
    for (const frozen of [undefined, 'pay', [1], ['a b']]) assert.deepEqual(codes(compareApprovals({ project: { ...list({ a: 'auto' }), frozen }, teamwain: list({ a: 'auto' }) })), ['noFrozenList']);
  });
});

describe('a list that is missing or damaged', () => {
  const ours = list({ a: 'auto', b: 'never' });
  const good = JSON.stringify(list({ a: 'auto', b: 'never' }));
  test('a good one is read; notes are allowed', () => {
    assert.deepEqual(codes(compareApprovals({ project: readApprovals(good), teamwain: ours })), []);
    assert.deepEqual(codes(compareApprovals({ project: readApprovals('{"schemaVersion":1,"note":"x","steps":[{"step":"a","level":"auto","note":"{\\"level\\": 1}"},{"step":"b","level":"never"}],"frozen":[]}'), teamwain: ours })), []);
  });
  test('missing = blocked', () => {
    assert.equal(readApprovals(undefined), null);
    const c = compareApprovals({ project: null, teamwain: ours });
    doubted(c);
    assert.deepEqual(codes(c), ['noList']);
  });
  test('damaged = blocked, whatever the damage is', () => {
    const texts = ['', '{', good.slice(0, -5), '[]', 'null', '1', '{}', good.replace('"schemaVersion":1', '"schemaVersion":2'), good.replace('"frozen"', '"frozn"'), good.replace('"a"', '"A"'), good.replace('"step":"a"', '"stp":"a"'),
      good.replace(/"steps":\[.*\],"f/, '"steps":{"a":"auto","b":"never"},"f'), good.replace('"level":"never"', '"level":"auto","level":"never"'), good.replace('"frozen":[]', '"frozen":["pay"],"frozen":[]'), good.replace('"level":"never"', '"level":"auto","lev\\u0065l":"never"')];
    for (const text of texts) {
      const c = compareApprovals({ project: readApprovals(text), teamwain: ours });
      doubted(c, text);
      assert.deepEqual(codes(c), ['brokenList'], text);
    }
  });
  test('a list over the size limit is damaged, although it would read as JSON', () => {
    assert.equal(readApprovals(good.padEnd(MAX_FILE_BYTES)).broken, undefined);
    assert.deepEqual(readApprovals(good.padEnd(MAX_FILE_BYTES + 1)), { broken: true });
  });
  test('a key written twice is found only within one object', () => {
    assert.equal(hasRepeatedKey('{"a":{"a":1},"b":[{"a":"a"},{"a":"}{"}],"c":"a"}'), false);
    for (const text of ['{"a":1,"a":1}', '{"x":[{"b":{},"a":"\\"","b":1}]}', '{"a" : 1, "a"\n: 2}']) assert.equal(hasRepeatedKey(text), true, text);
  });
  test('Teamwain that cannot be read, nothing to compare, or a result nobody knows blocks too', () => {
    assert.deepEqual(codes(compareApprovals({ project: readApprovals(good), teamwain: null })), ['noTeamwain', 'unknown']);
    assert.deepEqual(codes(compareApprovals({ project: list({}), teamwain: list({}) })), ['noTeamwain']);
    for (const nothing of [null, undefined]) assert.deepEqual(codes(nothing), ['noList']);
    const c = compare({ a: 'auto' }, { a: 'auto' });
    c.steps[0].result = 'maybe';
    assert.deepEqual(codes(c), ['unknown']);
  });
});

describe('what Teamwain does', () => {
  const TIERS = { schemaVersion: 1, A: { 'merge-pr': '' }, B: { 'merge-workflow-pr': '', 'ruleset-apply': '' }, C: {} };
  const KEY = 'MCowBQYDK2VwAyEA'.padEnd(59, 'A') + '=';
  const levels = (o = {}) => Object.fromEntries(teamwainApprovals({ config: { adapters: { deploy: 'none' } }, releaseTrain: { riskB: { requireTap: true } }, tiers: TIERS, ...o }).steps.map((s) => [s.step, s.level]));

  test('the weakest way through counts', () => {
    assert.deepEqual(levels(), { 'merge-pr': 'auto', 'merge-risk-b': 'auto', 'merge-workflow-pr': 'approve', 'ruleset-apply': 'approve' }, 'the command merge-pr asks nobody about risk B while the tiers say A');
    const strict = { ...TIERS, A: {}, B: { ...TIERS.B, 'merge-pr': '' } };
    assert.deepEqual([levels({ tiers: strict })['merge-pr'], levels({ tiers: strict })['merge-risk-b']], ['auto', 'approve'], 'the captain does not read the tiers');
    for (const riskB of [{}, { requireTap: 'true' }, { requireTap: true, mode: 'veto', recenzent: { publicKey: KEY } }]) assert.equal(levels({ tiers: strict, releaseTrain: { riskB } })['merge-risk-b'], 'auto', JSON.stringify(riskB));
    assert.equal(levels({ releaseTrain: { riskB: { requireTap: true, workflowVeto: true } } })['merge-workflow-pr'], 'auto');
  });

  test('data that cannot be read leave the level open; a step the tiers do not list is refused every time', () => {
    assert.deepEqual([levels({ releaseTrain: null })['merge-risk-b'], levels({ tiers: null })['merge-risk-b'], levels({ tiers: null })['ruleset-apply']], [null, null, null]);
    const of = (tiers) => levels({ tiers })['ruleset-apply'];
    assert.equal(of({ A: {}, B: {}, C: {} }), 'never');
    for (const broken of [{ A: { 'ruleset-apply': '' }, B: { 'ruleset-apply': '' } }, { A: { 'ruleset-apply': '' }, B: {}, C: { 'ruleset-apply': '' } }, { B: [] }, { B: {}, D: {} }, { A: { 'Ruleset-apply': '' }, B: {} }, []]) assert.equal(of(broken), null, JSON.stringify(broken));
    for (const config of [null, { adapters: { deploy: 'other' } }, { adapters: { deploy: 'constructor' } }]) assert.equal(teamwainApprovals({ config }), null);
  });

  test('the pull request with the fingerprints merges by itself, whatever the tiers say', () => {
    const config = { adapters: { deploy: 'firebase' } };
    for (const tiers of [TIERS, null, { ...TIERS, B: { ...TIERS.B, 'merge-records-pr': '' } }, { ...TIERS, C: { 'merge-records-pr': '' } }]) {
      const teamwain = teamwainApprovals({ config, tiers });
      for (const today of ['never', 'approve']) {
        const c = compareApprovals({ project: list({ 'merge-records-pr': today }), teamwain });
        assert.equal(resultOf(c, 'merge-records-pr'), 'looser', today);
        assert.deepEqual(approvalBlockers(c).find((b) => b.code === 'looser')?.items, ['merge-records-pr']);
      }
    }
    const dir = join(import.meta.dirname, '..', '..', '..', '.github', 'workflows');
    for (const workflow of ['deploy-functions', 'deploy-new-fn', 'deploy-admin-fn']) {
      const { jobs } = parse(readFileSync(join(dir, `teamwain-lib-${workflow}.yml`), 'utf8'));
      const merging = Object.values(jobs).filter((j) => j.steps?.some((s) => s.with?.task === 'records-merge'));
      assert.equal(merging.length, 1, workflow);
      assert.equal(merging[0].environment, undefined, `${workflow}: nobody is asked before the merge`);
    }
  });

  test('the automatic merge of the updates is a way through for a workflow; off or no key changes nothing', () => {
    const of = (updates) => levels({ config: { adapters: { deploy: 'none' }, ...(updates ? { updates } : {}) } });
    assert.deepEqual(of({ autoMerge: 'on' }), { ...levels(), 'merge-workflow-pr': 'auto' });
    for (const updates of [undefined, {}, { autoMerge: 'off' }]) assert.deepEqual(of(updates), levels(), JSON.stringify(updates));
  });

  test('every deploy adapter has exactly these steps', () => {
    const table = Object.fromEntries(Object.entries(DEPLOY_STEPS).map(([deploy, steps]) => [deploy, Object.fromEntries(Object.entries(steps).map(([step, { level }]) => [step, level]))]));
    assert.deepEqual(table, {
      none: {}, pages: { 'deploy-pages': 'auto' }, command: { 'deploy-command': 'approve' },
      firebase: {
        'deploy-functions': 'auto', hotfix: 'auto', 'deploy-hosting': 'auto', 'rollback-hosting': 'approve', 'deploy-rules': 'approve', 'deploy-new-fn': 'approve',
        'deploy-admin-fn': 'approve', 'manual-gate': 'approve', 'deploy-frozen': 'never', 'merge-records-pr': 'auto',
      },
    });
  });

  test('other parts of the settings bring their steps', () => {
    const config = { adapters: { deploy: 'command' }, app: { profile: 'web-auth' }, mobile: { release: { enabled: true } } };
    const l = levels({ config });
    assert.deepEqual([l['deploy-command'], l['backend-migrate'], l['mobile-release'], l['deploy-rules']], ['approve', 'auto', 'approve', undefined]);
  });

  test('locked functions come from the registry; a name with two records counts only when both are locked', () => {
    const f = (name, cls) => ({ name, class: cls });
    assert.deepEqual(frozenOf({ functions: [f('a', 'frozen'), f('b', 'normal'), f('c', 'frozen'), f('c', 'normal')] }), ['a']);
    for (const broken of [null, {}, { functions: {} }, { functions: [null] }]) assert.equal(frozenOf(broken), undefined);
    assert.equal('frozen' in teamwainApprovals({ config: { adapters: { deploy: 'firebase' } } }), false);
  });

  test('the table says what the library workflows really do, and none of them is left out', () => {
    const dir = join(import.meta.dirname, '..', '..', '..', '.github', 'workflows');
    const table = Object.values(DEPLOY_STEPS).flatMap((steps) => Object.values(steps)).filter((s) => s.workflow);
    for (const { workflow, level } of table) {
      const { jobs } = parse(readFileSync(join(dir, `teamwain-lib-${workflow}.yml`), 'utf8'));
      const waits = Object.values(jobs).filter((j) => /approval-environment/.test(JSON.stringify(j.environment ?? '')));
      assert.equal(waits.length > 0, level === 'approve', workflow);
      for (const job of waits) assert.ok([job.needs].flat().includes('environment-check'), workflow);
    }
    const READS_ONLY = ['deploy-prod-read'];
    const all = readdirSync(dir).map((f) => /^teamwain-lib-(deploy-.*)\.yml$/.exec(f)?.[1]).filter(Boolean);
    assert.deepEqual(all.filter((w) => !READS_ONLY.includes(w)).sort(), table.map((s) => s.workflow).filter((w) => w.startsWith('deploy-')).sort());
  });
});
