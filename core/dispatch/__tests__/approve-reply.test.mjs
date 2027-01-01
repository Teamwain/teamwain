// T80e (#750): a "yes" under the guard's question approves the start of a waiting risk B task. One test per safety rule 1-6.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVE_MARK, RISK_GUARD_MARK, approvalPlan, approveStep, askPlan, fingerprintLine, isPersonal, isYes, taskFingerprint } from '../approve-reply.mjs';
import { zadavatelRiskStep } from '../dispatch-zadavatel.mjs';
import { t } from '#core/i18n/index.mjs';

const OWNER = 'owner';
const actors = [OWNER];
const wq = { labels: { prompt: 'prompt', state: { navrh: 'prompt:navrh', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi' } } };
const T0 = '2026-12-22T06:00:00Z';
const T1 = '2026-12-22T07:00:00Z';
const BODY = '<!-- teamwain-idea-source: #1 -->\ntext';
const q = (fp) => ({ user: { login: OWNER, type: 'User' }, body: `${RISK_GUARD_MARK}\n${fingerprintLine(fp)}\n?`, created_at: T0, updated_at: T0 });
const say = (body, extra = {}) => ({ user: { login: OWNER, type: 'User' }, body, created_at: T1, updated_at: T1, ...extra });
const task = (comments, extra = {}) => {
  const i = { number: 5, state: 'open', title: 'T', body: BODY, labels: ['prompt', 'prompt:navrh'], ...extra };
  i.comments = comments(taskFingerprint(i));
  return i;
};
const plan = (i) => approvalPlan({ issues: [i] }, { wq, actors });
const approves = (c) => plan(task((fp) => [q(fp), c])).length === 1;

function fake(issue, events = []) {
  const calls = [];
  return { calls, client: { paginate: async () => events, call: async (m, p, b) => { if (m !== 'GET') calls.push([m, p, b]); return issue; } } };
}
const step = (issue, f, write = true) => approveStep({ client: f.client, snap: { issues: [issue] }, wq, actors, write, riskOfTask: () => ({ level: 'B', why: [], paths: [] }), question: (i, r, note) => `${RISK_GUARD_MARK}\n${note ?? ''}` });

describe('approve by reply', () => {
  it('rule 1: only after the question, on an open waiting task', () => {
    assert.equal(approves(say('ano')), true);
    assert.equal(plan(task((fp) => [say('ano', { created_at: T0, updated_at: T0 }), q(fp)])).length, 0); // older than the question
    assert.equal(plan(task(() => [say('ano')])).length, 0); // no question
    for (const extra of [{ state: 'closed' }, { labels: ['prompt:pripraveno'] }, { labels: ['prompt:navrh', 'prompt:bezi'] }]) assert.equal(plan(task((fp) => [q(fp), say('ano')], extra)).length, 0);
  });
  it('rule 2: a stranger, a bot and an AI session never approve', () => {
    assert.equal(approves(say('ano', { user: { login: 'cizi', type: 'User' } })), false);
    assert.equal(approves(say('ano', { user: { login: OWNER, type: 'Bot' } })), false);
    assert.equal(approves(say('ano', { performed_via_github_app: { slug: 'claude' } })), false);
    assert.equal(approvalPlan({ issues: [task((fp) => [q(fp), say('ano')])] }, { wq, actors: [] }).length, 0);
  });
  it('rule 2, the one exception (#976): the app of the overview from the settings, and nothing else about the answer gets easier', async () => {
    const via = (id, extra = {}, body = 'ano') => say(body, { performed_via_github_app: { id, slug: 'x' }, ...extra });
    const ok = (c, appId) => approvalPlan({ issues: [task((fp) => [q(fp), c])] }, { wq, actors, appId }).length === 1;
    assert.equal(ok(via(777), 777), true);
    for (const appId of [undefined, null, 778, '777']) assert.equal(ok(via(777), appId), false, String(appId));
    assert.equal(ok(say('ano', { performed_via_github_app: {} }), undefined), false);
    for (const c of [via(777, { user: { login: 'cizi', type: 'User' } }), via(777, { user: { login: OWNER, type: 'Bot' } }), via(777, { updated_at: '2026-12-22T08:00:00Z' }), via(777, {}, 'ano ano')]) assert.equal(ok(c, 777), false);
    assert.equal(isPersonal(via(777), actors), false, 'the shared rule (a release, a trial) has no exception');
    const i = task((fp) => [q(fp), via(777)]);
    const calls = async (appId) => { const f = fake(i); await zadavatelRiskStep({ client: f.client, snap: { issues: [structuredClone(i)] }, wq, riskCfg: null, actors, write: true, appId }); return f.calls.filter((c) => c[0] === 'PUT').length; };
    assert.deepEqual([await calls(777), await calls(undefined)], [1, 0]);
  });
  it('rule 3: the whole comment is exactly ano / yes / ja', () => {
    for (const ok of ['ano', ' Ano. ', 'YES!', 'ja']) assert.equal(isYes(ok), true, ok);
    for (const no of ['Ano, ale…', 'ano ano', 'ok', 'jo', '> ano', '']) assert.equal(isYes(no), false, no);
  });
  it('rule 4: an edited comment does not count', () => assert.equal(approves(say('ano', { updated_at: '2026-12-22T08:00:00Z' })), false));
  it('rule 4: a changed task text = no start, one sentence why and a new question', async () => {
    const i = task((fp) => [q(fp), say('ano')]);
    i.body += ' changed';
    const f = fake(i);
    await step(i, f);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0][0], 'POST');
    assert.ok(f.calls[0][2].body.startsWith(RISK_GUARD_MARK) && /[Tt]ext/.test(f.calls[0][2].body));
  });
  it('rule 5: only the start - the state label of this one task', async () => {
    const i = task((fp) => [q(fp), say('ano')]);
    const f = fake(i);
    await step(i, f);
    assert.deepEqual(f.calls.map((c) => [c[0], c[1]]), [['PUT', '/issues/5/labels'], ['POST', '/issues/5/comments']]);
    assert.deepEqual(f.calls[0][2].labels, ['prompt', 'prompt:pripraveno']);
  });
  it('rule 6: one answer = one confirmation; a used label or a shadow tick writes nothing', async () => {
    assert.equal(plan(task((fp) => [q(fp), say('ano'), say(`${APPROVE_MARK}\nok`)])).length, 0);
    const i = task((fp) => [q(fp), say('ano')]);
    const used = fake(i, [{ event: 'labeled', label: { name: 'prompt:pripraveno' }, created_at: T1 }]);
    await step(i, used);
    const shadow = fake(i);
    await step(i, shadow, false);
    assert.deepEqual([used.calls, shadow.calls], [[], []]);
  });
  it('a question written by the workflow bot counts (no dispatch token); its own yes never does', () => {
    const bot = { login: 'github-actions[bot]', type: 'Bot' };
    assert.equal(plan(task((fp) => [{ ...q(fp), user: bot }, say('ano')])).length, 1);
    assert.equal(approves(say('ano', { user: bot })), false);
  });
  it('asks once for a risk B task of the Zadavatel created in navrh', async () => {
    const i = task(() => []);
    const f = fake(i);
    await step(i, f);
    assert.equal(f.calls.length, 1);
    const snap = (x) => askPlan({ issues: [x] }, { wq, actors, riskOfTask: () => ({ level: 'B' }) }).length;
    assert.equal(snap(task((fp) => [q(fp)])), 0);
    assert.equal(snap(task(() => [], { body: 'hand made' })), 0);
  });

  it('a later "no" or another comment voids the question; a new "yes" after it gets the question again', async () => {
    const other = { login: 'owner2', type: 'User' };
    assert.equal(plan(task((fp) => [q(fp), say('ano'), say('Ne, počkej, nespouštěj')]))[0].again, true); // never a start
    assert.equal(plan(task((fp) => [q(fp), say('ano'), say('ne', { user: other, author_association: 'MEMBER' })])).length, 0);
    assert.equal(plan(task((fp) => [q(fp), say('ano'), say('ano', { updated_at: '2026-12-22T08:00:00Z' })]))[0].again, true);
    const i = task((fp) => [q(fp), say('## DEN — STOP', { performed_via_github_app: { slug: 'claude' } }), say('ano')]);
    const f = fake(i);
    await step(i, f);
    assert.equal(f.calls.length, 1);
    assert.ok(f.calls[0][0] === 'POST' && f.calls[0][2].body.startsWith(RISK_GUARD_MARK));
  });
  it('an edited question never approves and is asked again', async () => {
    const i = task((fp) => [{ ...q(fp), updated_at: T1 }, say('ano')]);
    assert.equal(plan(i).length, 0);
    const f = fake(i);
    await step(i, f);
    assert.deepEqual(f.calls.map((c) => [c[0], c[1]]), [['POST', '/issues/5/comments']]);
  });
  it('a used question of a rewritten task is asked again, once; unused, the same text or no fingerprint = nothing', () => {
    const asks = (comments, change = '') => { const i = task(comments); i.body += change; return askPlan({ issues: [i] }, { wq, actors, riskOfTask: () => ({ level: 'B' }) }).map((a) => a.stale); };
    const used = say(`${APPROVE_MARK}\nok`), now = taskFingerprint({ title: 'T', body: `${BODY} new` });
    assert.deepEqual(asks((fp) => [q(fp), say('ano'), used], ' new'), [true]);
    assert.deepEqual(asks((fp) => [q(fp), say('ano'), used]), []);
    assert.deepEqual(asks((fp) => [q(fp)], ' new'), []);
    assert.deepEqual(asks((fp) => [q(fp), say('ano'), used, q(now)], ' new'), []);
    assert.deepEqual(asks(() => [{ ...q(''), body: `${RISK_GUARD_MARK}\n?` }, used], ' new'), []);
    assert.deepEqual(asks((fp) => [q(fp), { ...used, user: { login: 'cizi', type: 'User' } }], ' new'), []); // a stranger uses nothing up
  });
  it('marks of a stranger consume nothing', () => {
    const stranger = { user: { login: 'cizi', type: 'User' }, author_association: 'NONE' };
    for (const body of [`${APPROVE_MARK}\nok`, '<!-- teamwain-budget v1 -->', RISK_GUARD_MARK]) assert.equal(plan(task((fp) => [q(fp), say(body, stranger), say('ano')])).length, 1, body);
  });
  it('a question from a login we do not know is not written again', async () => {
    for (const who of [{ user: { login: 'pat', type: 'User' }, author_association: 'COLLABORATOR' }, { user: { login: 'app[bot]', type: 'Bot' } }]) {
      const i = task((fp) => [{ ...q(fp), ...who }]);
      const f = fake(i);
      const { lines } = await step(i, f);
      assert.deepEqual(f.calls, []);
      assert.match(lines.join(), /trust\.actors/);
    }
    const fooled = task((fp) => [{ ...q(fp), user: { login: 'cizi', type: 'User' } }]);
    const f = fake(fooled);
    await step(fooled, f);
    assert.equal(f.calls.length, 1); // a stranger cannot silence the question
  });
  it('a failed label write = no confirmation, one new question', async () => {
    const i = task((fp) => [q(fp), say('ano')]);
    const f = fake(i);
    const call = f.client.call;
    f.client.call = async (m, p, b) => { if (m === 'PUT') throw Object.assign(new Error('x'), { status: 500 }); return call(m, p, b); };
    await step(i, f);
    assert.equal(f.calls.length, 1);
    assert.ok(f.calls[0][2].body.startsWith(RISK_GUARD_MARK) && !f.calls[0][2].body.includes(APPROVE_MARK));
  });
  it('a label event before the question does not block', async () => {
    const i = task((fp) => [q(fp), say('ano')]);
    const f = fake(i, [{ event: 'labeled', label: { name: 'prompt:pripraveno' }, created_at: '2026-12-22T05:00:00Z' }]);
    await step(i, f);
    assert.equal(f.calls[0][0], 'PUT');
  });
  it('the fresh read decides: closed, relabelled or rewritten = no start', async () => {
    const i = task((fp) => [q(fp), say('ano')]);
    for (const extra of [{ state: 'closed' }, { labels: ['prompt', 'prompt:bezi'] }]) {
      const f = fake({ ...i, ...extra });
      await step(i, f);
      assert.deepEqual(f.calls, []);
    }
    const f = fake({ ...i, body: `${i.body} changed` });
    await step(i, f);
    assert.deepEqual(f.calls.map((c) => c[0]), ['POST']);
  });

  const asksAgain = async (i, events) => {
    const f = fake(i, events);
    await step(i, f);
    assert.deepEqual(f.calls.map((c) => [c[0], c[1]]), [['POST', '/issues/5/comments']]);
    const body = f.calls[0][2].body;
    assert.ok(body.startsWith(RISK_GUARD_MARK));
    return body;
  };
  const at = (body, time, extra = {}) => say(body, { created_at: time, updated_at: time, ...extra });
  const secondTick = async (i, body, events) => {
    i.comments.push({ ...q(taskFingerprint(i)), body, created_at: '2026-12-22T10:00:00Z', updated_at: '2026-12-22T10:00:00Z' });
    const f = fake(i, events);
    await step(i, f);
    assert.deepEqual(f.calls, []);
  };

  it('a comment after the "yes" = no start, one new question; after a bare "no" silence', async () => {
    const bot = { user: { login: 'github-actions[bot]', type: 'Bot' } };
    for (const after of [say('díky'), say('Ne, počkej, nespouštěj'), say('hotovo', bot)]) {
      const i = task((fp) => [q(fp), say('ano'), after]);
      await secondTick(i, await asksAgain(i));
    }
    for (const no of ['ne', ' No. ', 'NEIN!']) assert.equal(plan(task((fp) => [q(fp), say('ano'), say(no)])).length, 0, no);
    assert.equal(plan(task((fp) => [q(fp), say('ano'), say('ne'), say('díky')])).length, 0);
    assert.equal(plan(task((fp) => [q(fp), say('díky')])).length, 0); // no "yes" = no question back
    assert.equal(plan(task((fp) => [q(fp), say('ne'), say('ano')]))[0].again, true);
  });
  it('a "yes" after a start by label and a return to draft gets a new question; an older one does not', async () => {
    const events = [{ event: 'labeled', label: { name: 'prompt:pripraveno' }, created_at: '2026-12-22T08:00:00Z' }];
    const i = task((fp) => [q(fp), at('ano', '2026-12-22T09:00:00Z')]);
    await secondTick(i, await asksAgain(i, events), events);
    const old = task((fp) => [q(fp), say('ano')]);
    const f = fake(old, events);
    await step(old, f);
    assert.deepEqual(f.calls, []);
  });
  it('an old question without a fingerprint: no start, a new question that claims no change', async () => {
    const i = task(() => [{ ...q(''), body: `${RISK_GUARD_MARK}\n?` }, say('ano')]);
    const body = await asksAgain(i);
    assert.ok(body.includes(t('dispatch.approve.unknown', {}, 'cs')) && !body.includes(t('dispatch.approve.stale', {}, 'cs')));
  });
});
