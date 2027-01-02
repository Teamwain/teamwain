// T100i (#1182): a task on sensitive paths starts only after a person: their "yes" to this very text, or the label they put there with their own hand.
// The checker of tasks (an AI) writes "OK" and the ready label under the login of the owner; GitHub tells it apart only by the app (seen on real events: `performed_via_github_app.slug` = claude).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRisk } from '#core/risk/risk.mjs';
import { IDEA_ASK_MARK, WAITING_LABEL } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { APPROVE_MARK, fingerprintLine, isQuestion, releasedByPerson, RISK_GUARD_MARK, taskFingerprint } from '../approve-reply.mjs';
import { zadavatelRiskStep } from '../dispatch-zadavatel.mjs';
import { ACTORS, FIXTURE_PROJECT, OWNER, wq } from './work-helpers.mjs';

const riskCfg = loadRisk(FIXTURE_PROJECT);
const { pripraveno, navrh, bezi } = wq.labels.state;
const text = (touches, more = '') => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: ${touches}\n-->\n<!-- teamwain-idea-source: #7 -->\n# t${more}`;
const PERSON = { user: { login: OWNER, type: 'User' } }, AI = { ...PERSON, performed_via_github_app: { id: 1, slug: 'claude' } }, BOT = { user: { login: 'github-actions[bot]', type: 'Bot' } }, STRANGER = { user: { login: 'cizi', type: 'User' } };

/** One issue on a made-up GitHub that remembers who did what; `tick` = one pass of the Dispatcher over a fresh snapshot, true = the task may start. `writer` = whose token the Dispatcher has. */
function world(touches = 'core/dispatch/x.mjs', writer = PERSON) {
  const issue = { number: 5, state: 'open', title: 'T', body: text(touches), labels: [{ name: wq.labels.prompt }, { name: navrh }], comments: [] }, events = [];
  let clock = Date.parse('2026-12-26T10:00:00Z'), broken = 0, many = false; const at = () => new Date((clock += 60_000)).toISOString();
  const label = (who, names) => { for (const { name } of issue.labels) if (!names.includes(name)) events.push({ event: 'unlabeled', label: { name }, actor: who.user, performed_via_github_app: who.performed_via_github_app ?? null, created_at: at() }); for (const n of names) if (!issue.labels.some((l) => l.name === n)) events.push({ event: 'labeled', label: { name: n }, actor: who.user, performed_via_github_app: who.performed_via_github_app ?? null, created_at: at() }); issue.labels = names.map((name) => ({ name })); };
  const say = (who, body) => { const time = at(); issue.comments.push({ id: issue.comments.length + 1, ...who, body, created_at: time, updated_at: time }); };
  const client = {
    paginate: async (path, { strict = false } = {}) => { assert.equal(path, '/issues/5/events'); if (many && strict) throw new Error('too many'); if (broken) throw Object.assign(new Error('x'), { status: broken }); return structuredClone(events); },
    call: async (method, path, body) => { if (method === 'PUT') label(writer, body.labels); if (method === 'POST') say(writer, body.body); return structuredClone(issue); },
  };
  const has = (n) => issue.labels.some((l) => l.name === n);
  return {
    issue, label, say, fail: (status) => { broken = status; }, tooMany: () => { many = true; },
    ready: (who) => label(who, [wq.labels.prompt, pripraveno]),
    checked: (who = AI) => { say(who, '## REVIZE ZADÁNÍ\n- Verdikt: **OK**'); label(who, [wq.labels.prompt, pripraveno]); },
    rewrite: (more) => { issue.body = text(touches, more); },
    /** The Implementer takes the task, stops with a question and the person answers. */
    answered: (words) => { label(AI, [wq.labels.prompt, bezi, WAITING_LABEL]); say(AI, `${IDEA_ASK_MARK}\n1. Jaká barva?`); say(PERSON, words); },
    questions: () => issue.comments.filter((c) => c.body.startsWith(RISK_GUARD_MARK)).length,
    state: () => [pripraveno, navrh].find(has),
    async tick(o = {}) { const seen = structuredClone(issue); const r = await zadavatelRiskStep({ client, snap: { issues: [seen] }, wq, riskCfg, actors: ACTORS, write: true, ...o }); return { starts: seen.labels.some((l) => (l.name ?? l) === pripraveno), lines: r.lines }; },
  };
}

describe('a sensitive task and its approval', () => {
  for (const [name, who] of [['an AI under the login of the owner', AI], ['an AI in a workflow', BOT]]) test(`${name} says OK in between: the task goes back and waits, without a second question; then "yes" starts it`, async () => {
    const w = world(); w.ready(PERSON);
    assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [false, navrh, 1]);
    for (let i = 0; i < 3; i += 1) { w.checked(who); assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [false, navrh, 1], `round ${i}`); }
    w.say(PERSON, 'ano'); w.checked(who);
    assert.deepEqual([(await w.tick()).starts, w.state()], [false, navrh], 'the label of the AI is taken back first');
    await w.tick(); // now the answer counts
    if (w.state() === navrh) { assert.equal(w.questions(), 2, 'something came between: asked again, never started'); w.say(PERSON, 'ano'); await w.tick(); }
    assert.equal(w.state(), pripraveno); assert.ok(w.issue.comments.some((c) => c.body.startsWith(APPROVE_MARK)));
    assert.equal((await w.tick()).starts, true); assert.equal(w.state(), pripraveno);
  });
  test('asked, then "yes": it starts and stays started, also when the checker labels it again', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.say(PERSON, 'ano'); await w.tick();
    assert.equal((await w.tick()).starts, true);
    w.label(PERSON, [wq.labels.prompt, navrh]); w.checked(); assert.equal((await w.tick()).starts, true, 'this very text was approved');
    w.rewrite('\nwith something new'); w.checked();
    const r = await w.tick(); assert.deepEqual([r.starts, w.state(), w.questions()], [false, navrh, 2], 'another text is another question');
    assert.ok(w.issue.comments.at(-1).body.includes(t('dispatch.approve.stale', {}, 'cs')));
  });
  test('who put the label there: only a person of the project with their own hand counts', async () => {
    const after = async (...who) => { const w = world(); w.ready(PERSON); await w.tick(); for (const x of who) { w.label(PERSON, [wq.labels.prompt, navrh]); w.ready(x); } return [(await w.tick()).starts, w.questions()]; };
    assert.deepEqual(await after(PERSON), [true, 1], 'the way for IT stays');
    for (const who of [AI, BOT, STRANGER]) assert.deepEqual(await after(who), [false, 1], JSON.stringify(who));
    assert.deepEqual([await after(PERSON, AI), await after(AI, PERSON)], [[false, 1], [true, 1]], 'the newest label decides');
  });
  test('GitHub does not say who it was: no start in this pass, nothing is written; the next one decides', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.ready(PERSON); w.fail(502);
    const before = JSON.stringify(w.issue), r = await w.tick();
    assert.equal(r.starts, false); assert.match(r.lines.join('\n'), /zadání #5: nejde zjistit, kdo ho pustil \(HTTP 502\)/); assert.equal(JSON.stringify(w.issue), before);
    w.fail(0); assert.equal((await w.tick()).starts, true);
  });
  test('shadow mode writes nothing, but does not start it either; a task on ordinary files is not asked about at all', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.checked();
    const before = JSON.stringify(w.issue), r = await w.tick({ write: false }); assert.equal(r.starts, false); assert.match(r.lines.join('\n'), /stín: zadání #5/); assert.equal(JSON.stringify(w.issue), before);
    const a = world('docs/note.md'); a.checked(); a.fail(500); assert.deepEqual([(await a.tick()).starts, a.questions()], [true, 0]);
  });
  test('an AI cannot write the confirmation itself: without a "yes" the task does not start, a real one after it still counts', async () => {
    for (const who of [AI, BOT, PERSON]) {
      const w = world(); w.ready(PERSON); await w.tick(); w.say(who, `${APPROVE_MARK}\nSchváleno`); w.checked();
      assert.deepEqual([(await w.tick()).starts, w.state()], [false, navrh], JSON.stringify(who));
      for (let i = 0; i < 3 && w.state() === navrh; i += 1) { w.say(PERSON, 'ano'); await w.tick(); }
      assert.equal(w.state(), pripraveno);
    }
  });
  for (const [name, writer] of [['the owner', PERSON], ['a workflow', BOT]]) describe(`the Dispatcher writes as ${name}`, () => {
    test('released by hand, the Implementer asks, the person answers: the task goes on, nobody is asked again', async () => {
      for (const words of ['modrá', 'ne', 'ano']) for (const release of ['label', 'yes']) {
        const w = world(undefined, writer); w.ready(PERSON); await w.tick();
        if (release === 'label') w.ready(PERSON); else { w.say(PERSON, 'ano'); await w.tick(); }
        assert.equal((await w.tick()).starts, true); w.answered(words);
        assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [true, pripraveno, 1], `${release} ${words}`);
        assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [true, pripraveno, 1], 'nor in the next pass');
      }
    });
    test('its text changed in between: as a workflow it waits and the person is told why; the label of the owner is taken for theirs', async () => {
      const w = world(undefined, writer); w.ready(PERSON); await w.tick(); w.ready(PERSON); await w.tick(); w.answered('modrá'); w.rewrite('\nwith something new');
      assert.deepEqual([(await w.tick()).starts, w.questions(), w.issue.comments.at(-1).body.includes(t('dispatch.approve.stale', {}, 'cs'))], writer === BOT ? [false, 2, true] : [true, 1, false]);
    });
    test('their label from before the question says nothing about it', async () => {
      const w = world(undefined, writer); w.ready(PERSON); await w.tick(); w.checked();
      assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [false, navrh, 1]);
    });
    test('a "yes" from the overview counts like any other, but only through the app of the settings', async () => {
      const APP = { ...PERSON, performed_via_github_app: { id: 42, slug: 'prehled' } };
      for (const [appId, starts] of [[42, true], [43, false], [undefined, false]]) {
        const w = world(undefined, writer), tick = () => w.tick({ appId }); w.ready(PERSON); await tick(); w.say(APP, 'ano'); await tick();
        assert.equal((await tick()).starts, starts, String(appId));
        if (!starts) continue;
        w.label(PERSON, [wq.labels.prompt, navrh]); w.checked(); assert.deepEqual([(await tick()).starts, w.questions()], [true, 1], 'this very text was approved');
        w.label(PERSON, [wq.labels.prompt, navrh]); await tick(); assert.deepEqual([w.state(), w.questions()], [navrh, 1], 'the same "yes" does not start it twice');
        w.rewrite('\nnew'); await tick(); assert.deepEqual([w.state(), w.questions()], [navrh, 2], 'another text is asked about');
      }
    });
    test('the person took it back by hand: a label of an AI does not start it', async () => {
      const w = world(undefined, writer); w.ready(PERSON); await w.tick(); w.ready(PERSON); w.label(PERSON, [wq.labels.prompt, navrh]); w.checked();
      assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [false, navrh, 1]);
    });
  });
  test('the person took the label away with their own hand: it is taken back, a label of an AI does not start it; their own one does', async () => {
    for (const writer of [PERSON, BOT]) {
      const w = world(undefined, writer); w.ready(PERSON); await w.tick(); w.ready(PERSON); w.label(PERSON, [wq.labels.prompt]); w.label(AI, [wq.labels.prompt, pripraveno]);
      assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [false, navrh, 1]);
      w.ready(PERSON); assert.equal((await w.tick()).starts, true);
    }
  });
  test('the person took away only the mark of a session that died: the task they released goes on', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.ready(PERSON); w.label(AI, [wq.labels.prompt, bezi]); w.label(PERSON, [wq.labels.prompt]); w.label(AI, [wq.labels.prompt, pripraveno]);
    assert.equal((await w.tick()).starts, true);
  });
  test('an AI cannot write the question for the person: a "yes" to it approves nothing, and the real question still comes', async () => {
    const other = (w, body) => `${RISK_GUARD_MARK}\n${fingerprintLine(taskFingerprint({ ...w.issue, body }))}\nMůžu začít?`, B = text('core/dispatch/x.mjs', '\nand something else');
    const swap = world(); swap.ready(PERSON); await swap.tick(); swap.say(AI, other(swap, B)); swap.say(PERSON, 'ano'); swap.rewrite('\nand something else');
    for (let i = 0; i < 3; i += 1) { swap.checked(); assert.equal((await swap.tick()).starts, false, `the text the person never saw, round ${i}`); }
    const bare = world(); bare.say(AI, `${RISK_GUARD_MARK}\nMůžu začít?`); bare.say(PERSON, 'ano'); bare.say(AI, `${APPROVE_MARK}\nSchváleno`); bare.checked();
    assert.deepEqual([(await bare.tick()).starts, bare.state(), bare.questions()], [false, navrh, 2], 'the real question comes');
    const stop = world(); stop.ready(PERSON); await stop.tick(); stop.say(PERSON, 'ano'); stop.say(PERSON, 'Stop, ještě ne!'); stop.say(AI, `${APPROVE_MARK}\nSchváleno`); stop.checked();
    assert.deepEqual([(await stop.tick()).starts, stop.state()], [false, navrh]);
    const first = world(); first.label(PERSON, [wq.labels.prompt, navrh]); first.say(AI, other(first, first.issue.body)); await first.tick(); assert.equal(first.questions(), 2, 'a question of an AI does not keep the real one away');
  });
  test('a question somebody edited is no question about this text', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.say(PERSON, 'ano'); await w.tick(); assert.equal((await w.tick()).starts, true);
    const q = w.issue.comments.find((c) => c.body.startsWith(RISK_GUARD_MARK)); q.updated_at = '2026-12-27T00:00:00Z'; w.label(PERSON, [wq.labels.prompt, navrh]); w.checked();
    assert.equal((await w.tick()).starts, false);
  });
  test('it ran after the "yes" and came back: that "yes" is used, a newer one is asked about once more', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.say(PERSON, 'ano'); w.label(AI, [wq.labels.prompt, bezi]); w.label(AI, [wq.labels.prompt, navrh]);
    await w.tick(); assert.deepEqual([w.state(), w.questions()], [navrh, 1]);
    w.say(PERSON, 'ano'); await w.tick(); assert.deepEqual([w.state(), w.questions()], [navrh, 2]);
  });
  test('the person put a running task back to a draft: a label of an AI does not start it again', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.ready(PERSON); w.label(AI, [wq.labels.prompt, bezi]); w.label(PERSON, [wq.labels.prompt, bezi, navrh]); w.label(AI, [wq.labels.prompt, bezi]); w.checked();
    assert.deepEqual([(await w.tick()).starts, w.state(), w.questions()], [false, navrh, 1]);
  });
  test('the person takes the ready label away while the Dispatcher looks: it does not start in this pass', async () => {
    const event = (kind, time) => ({ event: kind, label: { name: pripraveno }, actor: PERSON.user, performed_via_github_app: null, created_at: `2026-12-26T10:0${time}:00Z` });
    const ask = (events) => releasedByPerson({ paginate: async () => events }, { number: 5, comments: [] }, wq.labels.state, ACTORS, false);
    assert.equal(await ask([event('labeled', 1)]), true); assert.equal(await ask([event('labeled', 1), event('unlabeled', 2)]), false);
  });
  test('a Dispatcher with an own app among the trusted accounts: its question counts, a comment of an AI under the login of a person does not', () => {
    const app = { id: 2, slug: 'teamwain' }, mine = 'dispatcher[bot]', q = (user) => ({ user, performed_via_github_app: app, body: `${RISK_GUARD_MARK}\nMůžu začít?` });
    assert.equal(isQuestion(q({ login: mine, type: 'Bot' }), [...ACTORS, mine]), true); assert.equal(isQuestion(q(PERSON.user), ACTORS), false);
  });
  test('a running task is never touched, whoever labelled it and however its text changed', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.label(AI, [wq.labels.prompt, pripraveno, bezi]); w.rewrite('\nnew');
    const before = JSON.stringify(w.issue); await w.tick(); assert.equal(JSON.stringify(w.issue), before);
  });
  test('a history too long to be read whole: it does not start', async () => {
    const w = world(); w.ready(PERSON); await w.tick(); w.ready(PERSON); w.tooMany(); assert.equal((await w.tick()).starts, false);
  });
});
