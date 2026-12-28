// T94g3 (#953): tests reported as commit statuses. The captain and the replay of old PRs must say the same about the same data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferRedChecks, readTests, redCheckVerdict } from '#core/train/cli/plan-lib.mjs';
import { checksAt } from '../replay/state.mjs';
import { AFTER, AT, BEFORE, github, json, results, run, TRAIN } from './replay-helpers.mjs';

const GATE = 'brana/check-full';
const WATCHED = { train: { ...TRAIN, redCheckWatch: [GATE] } };
const status = (state, context = GATE, created_at = BEFORE) => ({ context, state, created_at });
const check = (conclusion, name = GATE, id = 1) => ({ id, name, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at: BEFORE, completed_at: conclusion ? BEFORE : null, check_suite: { id } });

const CASES = [
  ['nothing', [], [], 'ok'],
  ['green status', [], [status('success')], 'ok'],
  ['red status', [], [status('failure')], 'red'],
  ['error', [], [status('error')], 'red'],
  ['pending', [], [status('pending')], 'running'],
  ['the newest wins: green', [], [status('success'), status('failure')], 'ok'],
  ['the newest wins: red', [], [status('failure'), status('pending')], 'red'],
  ['green check run, red status', [check('success')], [status('failure')], 'red'],
  ['red check run, green status', [check('failure')], [status('success')], 'red'],
  ['green check run, pending status', [check('success')], [status('pending')], 'running'],
  ['running check run, green status', [check(null)], [status('success')], 'running'],
  ['only check runs', [check('success'), check('failure', 'other', 2)], [], 'ok'],
  ['records of Teamwain', [], [status('failure', 'release-train/b-approval'), status('pending', 'release-train/workflows-approval')], 'ok'],
  ['a state nobody knows', [], [status('new-state')], 'red'],
];

test('the same data through the captain and through the replay: the same answer', async () => {
  for (const watch of [[GATE], [GATE, 'release-train/'], ['brana']]) for (const [name, checkRuns, statuses, expected] of CASES) {
    const gh = { call: async () => ({ check_runs: checkRuns }), paginate: async () => statuses };
    const captain = await readTests(gh, 'a'.repeat(40), watch);
    const replayed = checksAt({ checkRuns, statuses }, AT);
    assert.equal(redCheckVerdict(captain, watch).state, expected, `captain: ${name}`);
    assert.equal(redCheckVerdict(replayed, watch).state, expected, `replay: ${name}`);
    assert.equal(deferRedChecks([{ number: 1, checkRuns: captain }], watch).ok.length, expected === 'ok' ? 1 : 0, name);
  }
});

test('over GitHub: a test reported only as a status is compared; a later status is not', async (t) => {
  const prs = [
    { n: 1, runs: [], statuses: [status('success')] }, { n: 2, runs: [], statuses: [status('failure')] },
    { n: 3, runs: [], statuses: [status('failure', GATE, AFTER), status('success')] },
  ];
  assert.deepEqual(results(await json(t, github(prs), WATCHED)), { 1: 'same', 2: 'stricter redTests', 3: 'same' });
});

test('a watched check that was not on the head: said once with its PRs, the result does not change', async (t) => {
  const prs = [{ n: 1, runs: [], statuses: [status('success')] }, { n: 2, statuses: [status('failure', GATE, AFTER)] }];
  const report = await json(t, github(prs), WATCHED);
  assert.deepEqual(Object.fromEntries(report.pulls.map((p) => [p.number, p.missingChecks])), { 1: [], 2: [GATE] });
  assert.deepEqual(results(report), { 1: 'same', 2: 'unknown noTests' });
  assert.match(await run(t, github(prs), WATCHED), /^Hlídaná kontrola brana\/check-full tu neběžela: #2$/m);
  assert.match(await run(t, github(prs), { ...WATCHED, pull: 2 }), /^Hlídaná kontrola brana\/check-full tu neběžela: #2$/m);
  assert.match(await run(t, github([{ n: 1 }, { n: 2 }]), WATCHED), /tu neběžela: všechna PR$/m);
  assert.doesNotMatch(await run(t, github(prs)), /neběžela/, 'nobody said what to watch');
});
