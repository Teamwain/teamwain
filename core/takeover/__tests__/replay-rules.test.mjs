// T94g1 (#911): the pure part of the replay — the state at the moment of the merge, the decision and the comparison.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, decide } from '../replay/decide.mjs';
import { approvalsAt, checksAt, labelsAt } from '../replay/state.mjs';

const AT = '2026-01-02T10:00:00Z';
const BEFORE = '2026-01-02T09:00:00Z';
const AFTER = '2026-01-02T11:00:00Z';
const HEAD = 'a'.repeat(40);
const label = (name, created_at, event = 'labeled', login = 'boss') => ({ event, created_at, label: { name }, actor: { login } });

test('labels: only what was there at the moment of the merge', () => {
  const events = [label('old', BEFORE), label('gone', BEFORE), label('gone', BEFORE, 'unlabeled'), label('late', AFTER)];
  assert.deepEqual([...labelsAt(events, AT)], [['old', 'boss']]);
  assert.deepEqual([...labelsAt([label('now', AT), { event: 'merged', created_at: AT }, label('same-second', AT)], AT).keys()], ['now'], 'the order decides within one second');
  assert.deepEqual([...labelsAt([{ event: 'closed', created_at: AT }, label('same-second', AT)], AT).keys()], []);
});

const run = (o) => ({ id: 1, name: 'test', status: 'completed', conclusion: 'success', started_at: BEFORE, completed_at: BEFORE, ...o });

test('checks: the newest of each name, what finished later was still running, records of Teamwain are not tests', () => {
  const states = (checkRuns, statuses = []) => checksAt({ checkRuns, statuses }, AT).map((c) => [c.name, c.status, c.conclusion]);
  assert.deepEqual(states([run({ id: 2 }), run({ conclusion: 'failure' })]), [['test', 'completed', 'success']]);
  assert.deepEqual(states([run({ conclusion: 'failure' }), run({ id: 2, started_at: AFTER, completed_at: AFTER })]), [['test', 'completed', 'failure']], 'repeated after the merge');
  assert.deepEqual(states([run({ completed_at: AFTER })]), [['test', 'in_progress', null]]);
  const suite = (id, o) => run({ id, check_suite: { id: o.suite }, ...o });
  assert.deepEqual(states([suite(1, { suite: 1, conclusion: 'failure' }), suite(2, { suite: 2 })]).map((c) => c[2]), ['failure', 'success'], 'two suites are two checks');
  assert.deepEqual(states([suite(1, { suite: 1, conclusion: 'failure' }), suite(2, { suite: 1 })]).map((c) => c[2]), ['success'], 'repeated in one suite');
  const status = (context, state, created_at = BEFORE) => ({ context, state, created_at });
  assert.deepEqual(states([], [status('ci', 'success'), status('ci', 'pending'), status('late', 'failure', AFTER), status('release-train/b-approval', 'failure')]), [['ci', 'completed', 'success']]);
});

const review = (o = {}) => ({ state: 'APPROVED', submitted_at: BEFORE, commit_id: HEAD, author_association: 'MEMBER', user: { login: 'boss', type: 'User' }, ...o });
const approvals = (reviews, trust = { actors: ['boss'] }, authors = ['boss'], events = []) => approvalsAt({ reviews, statuses: [], events, head: HEAD, authors, trust }, AT);

test('approvals: a trusted person, this head, in time, not of their own task in a team', () => {
  assert.deepEqual(approvals([review()]), { counts: true, person: true });
  assert.deepEqual(approvals([review({ commit_id: 'b'.repeat(40) })]), { counts: false, person: true });
  assert.deepEqual(approvals([review({ submitted_at: AFTER })]), { counts: false, person: false });
  assert.deepEqual(approvals([review(), review({ state: 'CHANGES_REQUESTED' })]), { counts: false, person: false });
  assert.deepEqual(approvals([review({ user: { login: 'boss', type: 'Bot' } })]), { counts: false, person: false });
  assert.deepEqual(approvals([review({ user: { login: 'stranger', type: 'User' }, author_association: 'NONE' })]), { counts: false, person: false });
  assert.equal(approvals([review()], { actors: ['boss', 'ann'] }).counts, false, 'own task');
  assert.equal(approvals([review()], { actors: ['boss', 'ann'] }, ['ann']).counts, true);
});

test('approvals: a dismissed review counts until it was dismissed', () => {
  const gone = [review({ id: 9, state: 'DISMISSED' })];
  const dismissed = (created_at, state = 'approved', review_id = 9) => ({ event: 'review_dismissed', created_at, dismissed_review: { review_id, state } });
  const say = (events) => approvals(gone, undefined, undefined, events);
  assert.deepEqual(say([dismissed(AFTER)]), { counts: true, person: true });
  assert.deepEqual(say([{ event: 'merged', created_at: AT }, dismissed(AT)]), { counts: true, person: true }, 'the order decides within one second');
  assert.deepEqual(say([dismissed(BEFORE)]), { counts: false, person: false });
  assert.deepEqual(say([dismissed(AFTER, 'changes_requested')]), { counts: false, person: false });
  for (const events of [[], [dismissed(AFTER, 'approved', 8)], [dismissed(AFTER, undefined, 9)].map((e) => ({ ...e, dismissed_review: { review_id: 9 } }))]) assert.equal(say(events), null);
});

const rules = (cfg = {}) => ({ cfg: { labels: { ready: 'ready' }, trust: { actors: ['boss'] }, riskB: { requireTap: true }, ...cfg }, defaultBranch: 'main', stopLabels: ['blocked'] });
const facts = (o = {}) => ({
  pull: { title: 'x', head: { ref: 'f', repo: { full_name: 'o/r' } }, base: { ref: 'main', repo: { full_name: 'o/r' } } },
  files: ['src/a.js'], risk: { level: 'A', reasons: [] }, scope: { status: 'ok', mode: 'block' }, scopeRead: true, labels: new Map(), commits: ['x'],
  checks: [{ name: 'test', status: 'completed', conclusion: 'success' }], ...o,
});
const decided = (o, cfg) => { const d = decide(facts(o), rules(cfg)); return [d.mayMerge, d.approval, ...d.stops, ...d.missing]; };

test('decision: every stop and every missing fact', () => {
  assert.deepEqual(decided(), ['yes', 'none']);
  assert.deepEqual(decided({ risk: { level: 'B', reasons: [] } }), ['yes', 'person']);
  assert.deepEqual(decided({ risk: { level: 'B', reasons: [] } }, { riskB: {} }), ['yes', 'none'], 'the project does not ask for a tap');
  assert.deepEqual(decided({ risk: { level: 'B', reasons: [] } }, { riskB: { requireTap: true, mode: 'veto' } }), ['yes', 'veto']);
  assert.deepEqual(decided({ files: ['.github/workflows/ci.yml'] }, { riskB: {} }), ['yes', 'person']);
  const pull = facts().pull;
  assert.deepEqual(decided({ pull: { ...pull, head: { ref: 'f', repo: null } } }), ['no', 'none', 'fork']);
  assert.deepEqual(decided({ pull: { ...pull, base: { ...pull.base, ref: 'next' } } }), ['no', 'none', 'otherBase']);
  assert.deepEqual(decided({}, { regenBranches: ['f'] }), ['unknown', 'none', 'botPull']);
  assert.deepEqual(decided({ labels: new Map([['blocked', 'boss']]) }), ['no', 'none', 'stopLabel']);
  assert.deepEqual(decided({ labels: new Map([['ready', 'boss']]) }), ['yes', 'none']);
  assert.deepEqual(decided({ labels: new Map([['ready', 'stranger']]) }), ['no', 'none', 'readyLabel']);
  assert.deepEqual(decided({ labels: new Map([['ready', 'x[bot]']]) }), ['unknown', 'none', 'readyLabel']);
  assert.deepEqual(decided({ scope: { status: 'outside', mode: 'block' } }), ['no', 'none', 'scope']);
  assert.deepEqual(decided({ scope: { status: 'outside', mode: 'report' }, scopeRead: false }), ['yes', 'none']);
  assert.deepEqual(decided({ scope: { status: 'unknown', mode: 'block' }, scopeRead: false }), ['unknown', 'none', 'scope']);
  assert.deepEqual(decided({ commits: ['fix [docs-skip] short'] }), ['no', 'none', 'docsSkip']);
  const check = (conclusion, status = 'completed', name = 'test') => ({ checks: [{ name, status, conclusion }] });
  assert.deepEqual(decided(check('failure')), ['no', 'none', 'redTests']);
  assert.deepEqual(decided(check(null, 'in_progress')), ['no', 'none', 'runningTests']);
  assert.deepEqual(decided(check('skipped')), ['unknown', 'none', 'noTests'], 'a skipped test proves nothing');
  assert.deepEqual(decided(check('failure', 'completed', 'preview'), { redCheckWatch: ['test'] }), ['unknown', 'none', 'noTests'], 'only the watched checks count');
  assert.deepEqual(decided({ labels: null, commits: null, checks: null, risk: { level: null, reasons: [] } }), ['unknown', 'unknown', 'labels', 'commits', 'tests', 'risk']);
});

test('comparison: the whole table', () => {
  const none = { counts: false, person: false };
  const counted = { counts: true, person: true };
  const say = (mayMerge, approval, merged, approvals = none, byTrusted = false) => compare({ mayMerge, approval, stops: ['redTests'], missing: ['risk'] }, { merged, approvals, byTrusted }).result;
  assert.equal(say('no', 'none', true), 'stricter');
  assert.equal(say('no', 'none', false), 'same');
  for (const merged of [true, false]) assert.equal(say('unknown', 'none', merged), 'unknown');
  for (const merged of [true, false]) assert.equal(say('yes', 'none', merged, null), 'unknown');
  assert.equal(say('yes', 'none', false), 'looser');
  assert.equal(say('yes', 'none', true), 'same');
  assert.equal(say('yes', 'none', true, { counts: false, person: true }), 'looser');
  assert.equal(say('yes', 'person', true, counted), 'same');
  assert.equal(say('yes', 'person', false, counted), 'looser');
  assert.equal(say('yes', 'person', false), 'same');
  assert.equal(say('yes', 'person', true), 'stricter');
  assert.equal(say('yes', 'person', true, none, true), 'unknown', 'a trusted account merged it, nobody knows whether a person did');
  assert.equal(say('yes', 'veto', true), 'unknown');
});

test('running tests only put a closed PR off, another stop refuses it', () => {
  const say = (stops, merged) => compare({ mayMerge: 'no', approval: 'none', stops, missing: [] }, { merged, approvals: null, byTrusted: null });
  assert.deepEqual(say(['runningTests'], false), { result: 'unknown', reasons: ['runningTests'] });
  assert.deepEqual(say(['runningTests'], true), { result: 'stricter', reasons: ['runningTests'] });
  assert.deepEqual(say(['fork', 'runningTests'], false), { result: 'same', reasons: ['fork'] });
});
