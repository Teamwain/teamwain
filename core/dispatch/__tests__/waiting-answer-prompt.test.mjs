// T19a4 (#444): the answer of the person to a question of the IMPLEMENTER (task = label `prompt`) takes the task back to the queue (`prompt:pripraveno`).
// Offline: a fake GitHub client remembers the writes. Includes mutation tests (the trust check / the budget check removed from the source = the tests fail).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ANSWER_ACK_MARK, promptAnswerPlan, promptAnswerStep, promptAnswered, waitingAnswerPlan, zadavatelRiskStep } from '../dispatch-zadavatel.mjs';
import { BUDGET_MARK } from '../usage-ledger.mjs';
import { IDEA_ASK_MARK, IDEA_LABEL, WAITING_LABEL } from '#core/human/constants.mjs';
import { ACTORS, OWNER, REPO, wq } from './work-helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const { bezi, pripraveno, navrh } = wq.labels.state;
const NOW = new Date('2026-12-15T12:00:00Z');
const at = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const note = (body, ago, id, login = OWNER, type = 'User') => ({ id, user: { login, type }, body, created_at: at(ago) });
const ASK = (ago = 50, id = 10, login = OWNER) => note(`${IDEA_ASK_MARK}\nChybí: pro koho to je? Když neodpovíš, použiju: pro mě.`, ago, id, login);
const BUDGET = (ago = 45, id = 12) => note(`${BUDGET_MARK} pct=6 rounds=3 -->\nrozpočet vyčerpán`, ago, id, 'teamwain-bot', 'Bot');
const task = (number, comments, over = {}) => ({ number, state: 'open', user: { login: OWNER }, labels: [{ name: wq.labels.prompt }, { name: bezi }, { name: WAITING_LABEL }, { name: 'extra' }], body: 'zadání', comments, ...over });
const snapOf = (issues) => ({ now: NOW, repo: REPO, issues, ideas: [], closedOrMerged: new Set(), prs: [] });
const names = (i) => i.labels.map((l) => (typeof l === 'string' ? l : l.name));
const plan = (issues, actors = ACTORS) => promptAnswerPlan(snapOf(issues), { wq, actors });

function fakeGh(current, { failPut = false, failPost = false } = {}) {
  const calls = [];
  return {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      const n = Number(/issues\/(\d+)/.exec(path)?.[1]);
      if (method === 'GET') return current[n];
      if (failPut && method === 'PUT') { const e = new Error('x'); e.status = 403; throw e; }
      if (failPost && method === 'POST') { const e = new Error('x'); e.status = 500; throw e; }
      return {};
    },
  };
}
const writes = (gh) => gh.calls.filter((c) => c.method !== 'GET');
const LIVE = (n, labels = [wq.labels.prompt, bezi, WAITING_LABEL, 'extra']) => ({ [n]: { number: n, state: 'open', labels: labels.map((name) => ({ name })) } });

describe('promptAnswerPlan', () => {
  test('answer of a trusted author after the question -> planned', () => {
    assert.deepEqual(plan([task(5, [ASK(), note('Pro moji rodinu.', 40, 11)])]), [{ number: 5 }]);
  });
  test('a state `pripraveno` + waiting label is handled as well', () => {
    const t = task(5, [ASK(), note('Pro rodinu.', 40, 11)], { labels: [{ name: wq.labels.prompt }, { name: pripraveno }, { name: WAITING_LABEL }] });
    assert.deepEqual(plan([t]), [{ number: 5 }]);
  });
  test('a stranger answers -> nothing', () => {
    assert.deepEqual(plan([task(5, [ASK(), note('Pro koho?', 40, 11, 'cizi')])]), []);
  });
  test('a bot answers (even one listed in trust.actors) -> nothing', () => {
    assert.deepEqual(plan([task(5, [ASK(), note('auto', 40, 11, 'github-actions[bot]', 'Bot')])], [OWNER, 'github-actions[bot]']), []);
    assert.deepEqual(plan([task(5, [ASK(), note('x', 40, 11, OWNER, 'Bot')])]), []);
  });
  test('T257: a question of a session bot counts only when the project names it; an edited answer to it does not', () => {
    const bot = 'github-actions[bot]', asked = { ...ASK(), user: { login: bot, type: 'Bot' } }, answer = note('Pro účetní.', 40, 11);
    const ready = (comments, sessionBots) => promptAnswerPlan(snapOf([task(5, comments)]), { wq, actors: ACTORS, sessionBots }).length === 1;
    const fresh = { ...answer, updated_at: answer.created_at }, edited = { ...answer, updated_at: at(1) };
    assert.equal(ready([asked, fresh], [bot]), true); assert.equal(ready([asked, fresh], []), false); assert.equal(ready([asked, edited], [bot]), false);
    assert.equal(ready([ASK(), edited], [bot]), true, 'a question asked by Claude: as before'); assert.equal(ready([asked, { ...fresh, user: { login: 'cizi', type: 'User' } }], [bot]), false);
  });
  test('a question of a stranger is not a question of the factory -> nothing', () => {
    assert.deepEqual(plan([task(5, [ASK(50, 10, 'cizi'), note('odpověď', 40, 11)])]), []);
  });
  test('an answer BEFORE the question, no question at all, only the question -> nothing', () => {
    assert.deepEqual(plan([task(5, [note('dřív', 90, 9), ASK(50, 10)])]), []);
    assert.deepEqual(plan([task(5, [note('jen komentář', 90, 9)])]), []);
    assert.deepEqual(plan([task(5, [ASK()])]), []);
  });
  test('only the newest question counts (an answer to the first one, then a second question)', () => {
    assert.deepEqual(plan([task(5, [ASK(90, 10), note('odpověď', 70, 11), ASK(50, 12)])]), []);
    assert.deepEqual(plan([task(5, [ASK(90, 10), note('odpověď', 70, 11), ASK(50, 12), note('druhá odpověď', 40, 13)])]), [{ number: 5 }]);
  });
  test('the acknowledgement of the factory is not an answer', () => {
    assert.equal(promptAnswered(task(5, [ASK(), note(`${ANSWER_ACK_MARK}\nodpověď přijata`, 40, 11)]), ACTORS), false);
  });
  test('without the waiting label, closed, PR, no trusted actors, other state (navrh), no state -> nothing', () => {
    const c = [ASK(), note('Pro rodinu.', 40, 11)];
    const lab = (...n) => n.map((name) => ({ name }));
    const list = [task(1, c, { labels: lab(wq.labels.prompt, bezi) }), task(2, c, { state: 'closed' }), task(3, c, { pull_request: {} }),
      task(4, c, { labels: lab(wq.labels.prompt, navrh, WAITING_LABEL) }), task(6, c, { labels: lab(wq.labels.prompt, WAITING_LABEL) })];
    assert.deepEqual(plan(list), []);
    assert.deepEqual(plan([task(7, c)], []), []);
  });
  test('budget stop (#432): an answer after the budget comment does NOT unblock; neither does an answer after question + budget', () => {
    assert.deepEqual(plan([task(5, [BUDGET(), note('jo, pokračuj', 40, 11)])]), []);
    assert.deepEqual(plan([task(5, [ASK(90, 9), BUDGET(45, 10), note('odpověď', 40, 11)])]), []);
    assert.deepEqual(plan([task(5, [ASK(90, 9), note('odpověď', 80, 10), BUDGET(45, 11)])]), []);
  });
  test('budget stop first, a NEWER question and an answer to it -> unblocked (the question is the newest stop)', () => {
    assert.deepEqual(plan([task(5, [BUDGET(90, 9), ASK(60, 10), note('odpověď', 40, 11)])]), [{ number: 5 }]);
  });
  test('an idea (label teamwain:idea) keeps the old path: not planned here, still planned by waitingAnswerPlan', () => {
    const labels = [{ name: wq.labels.prompt }, { name: IDEA_LABEL }, { name: bezi }, { name: WAITING_LABEL }];
    const i = task(5, [ASK(), note('Pro rodinu.', 40, 11)], { labels });
    assert.deepEqual(plan([i]), []);
    assert.deepEqual(waitingAnswerPlan({ ideas: [i] }, { actors: ACTORS }), [{ number: 5, useDefaults: false }]);
    const idea = { ...i, labels: [{ name: IDEA_LABEL }, { name: WAITING_LABEL }] };
    assert.deepEqual(waitingAnswerPlan({ ideas: [idea] }, { actors: ACTORS }), [{ number: 5, useDefaults: false }]);
  });
});

describe('promptAnswerStep (live)', () => {
  const answered = () => task(5, [ASK(), note('Pro moji rodinu.', 40, 11)]);
  test('the answer -> one PUT (waiting + bezi away, pripraveno on, others stay) and ONE ack comment', async () => {
    const i = answered(); const gh = fakeGh(LIVE(5));
    const r = await promptAnswerStep({ client: gh, snap: snapOf([i]), wq, actors: ACTORS, write: true, lang: 'cs' });
    const w = writes(gh);
    assert.deepEqual(w[0], { method: 'PUT', path: '/issues/5/labels', body: { labels: [wq.labels.prompt, 'extra', pripraveno] } });
    assert.equal(w.length, 2); assert.equal(w[1].path, '/issues/5/comments');
    assert.ok(w[1].body.body.startsWith(ANSWER_ACK_MARK)); assert.match(w[1].body.body, /Generated by \[Claude Code\]/);
    assert.match(r.lines[0], /^#5: odpověď přijata/);
    assert.deepEqual(names(i).sort(), [wq.labels.prompt, 'extra', pripraveno].sort(), 'the snapshot is updated for the same tick');
  });
  test('idempotent: the second run (the label is gone) writes nothing', async () => {
    const gh = fakeGh(LIVE(5, [wq.labels.prompt, pripraveno]));
    const snap = snapOf([answered()]);
    await promptAnswerStep({ client: fakeGh(LIVE(5)), snap, wq, actors: ACTORS, write: true });
    const r = await promptAnswerStep({ client: gh, snap, wq, actors: ACTORS, write: true });
    assert.deepEqual([r.lines, gh.calls], [[], []]);
  });
  test('the label vanished between the snapshot and the write (fresh read) -> no write', async () => {
    const gh = fakeGh(LIVE(5, [wq.labels.prompt, bezi]));
    const r = await promptAnswerStep({ client: gh, snap: snapOf([answered()]), wq, actors: ACTORS, write: true });
    assert.equal(writes(gh).length, 0); assert.deepEqual(r.lines, []);
  });
  test('shadow tick (write false) -> no call at all, a line only', async () => {
    const gh = fakeGh({});
    const r = await promptAnswerStep({ client: gh, snap: snapOf([answered()]), wq, actors: ACTORS, write: false });
    assert.equal(gh.calls.length, 0); assert.match(r.lines[0], /^stín: #5/);
  });
  test('a failed label write -> a line with the HTTP code, no comment, the next tick tries again', async () => {
    const gh = fakeGh(LIVE(5), { failPut: true });
    const r = await promptAnswerStep({ client: gh, snap: snapOf([answered()]), wq, actors: ACTORS, write: true });
    assert.match(r.lines[0], /#5.*HTTP 403/); assert.ok(!gh.calls.some((c) => c.path.includes('/comments')));
  });
  test('a failed comment -> the labels are already swapped, a line says so, nothing throws', async () => {
    const r = await promptAnswerStep({ client: fakeGh(LIVE(5), { failPost: true }), snap: snapOf([answered()]), wq, actors: ACTORS, write: true });
    assert.ok(r.lines.some((l) => /komentář nejde zapsat.*HTTP 500/.test(l)));
  });
  test('budget stop in the comments -> no call at all', async () => {
    const gh = fakeGh(LIVE(5));
    await promptAnswerStep({ client: gh, snap: snapOf([task(5, [BUDGET(), note('odpověď', 40, 11)])]), wq, actors: ACTORS, write: true });
    assert.equal(gh.calls.length, 0);
  });
  test('zadavatelRiskStep runs the step (the wiring needs no other change)', async () => {
    const gh = fakeGh(LIVE(5));
    const r = await zadavatelRiskStep({ client: gh, snap: snapOf([answered()]), wq, riskCfg: null, actors: ACTORS, write: true });
    assert.equal(writes(gh).filter((c) => c.path === '/issues/5/labels').length, 1);
    assert.ok(r.lines.some((l) => l.startsWith('#5')));
  });
});

describe('mutation: without the trust.actors / bot / budget check the tests above fail', () => {
  let seq = 0; // a NEW file name per mutant: the ESM cache would return the first mutant for the same URL
  const mutate = async (from, to, fn) => {
    const src = readFileSync(join(HERE, '../dispatch-zadavatel.mjs'), 'utf8');
    assert.ok(src.includes(from), `the line of the check is there (the mutation targets it): ${from}`);
    const copy = join(HERE, `../dispatch-zadavatel-mutant-prompt${seq += 1}.tmp.mjs`);
    writeFileSync(copy, src.replace(from, to));
    try { await fn(await import(pathToFileURL(copy).href), await import('../dispatch-zadavatel.mjs')); } finally { rmSync(copy, { force: true }); }
  };
  const ANSWER_GUARD = "isActor(c?.user?.login, actors) && c?.user?.type !== 'Bot' && !skip.some";
  test('trust + bot check removed -> a stranger and a bot unblock the task', () => mutate(ANSWER_GUARD, 'true && !skip.some', (m, real) => {
    const stranger = task(5, [ASK(), note('Pro koho?', 40, 11, 'cizi')]); const bot = task(6, [ASK(), note('x', 40, 11, OWNER, 'Bot')]);
    assert.equal(m.promptAnswered(stranger, ACTORS), true, 'mutant: a stranger counts'); assert.equal(m.promptAnswered(bot, ACTORS), true, 'mutant: a bot counts');
    assert.equal(real.promptAnswered(stranger, ACTORS), false); assert.equal(real.promptAnswered(bot, ACTORS), false);
  }));
  test('budget check removed -> an answer after a budget stop unblocks the task', () => mutate("if (startsWithMark(normBody(c), BUDGET_MARK)) { last = n; kind = 'budget'; } else if", 'if (false) { last = n; kind = \'budget\'; } else if', (m, real) => {
    const i = task(5, [BUDGET(), note('odpověď', 40, 11)]);
    assert.equal(m.promptAnswered(i, ACTORS), false, 'sanity: without any question the mutant still says no');
    const j = task(6, [ASK(90, 9), BUDGET(45, 10), note('odpověď', 40, 11)]);
    assert.equal(m.promptAnswered(j, ACTORS), true, 'mutant: the budget stop is ignored');
    assert.equal(real.promptAnswered(j, ACTORS), false);
  }));
  test('question-author check removed -> a question of a stranger counts', () => mutate("} else if (isActor(c?.user?.login, actors) && startsWithMark(normBody(c), IDEA_ASK_MARK)) {", '} else if (startsWithMark(normBody(c), IDEA_ASK_MARK)) {', (m, real) => {
    const i = task(5, [ASK(50, 10, 'cizi'), note('odpověď', 40, 11)]);
    assert.equal(m.promptAnswered(i, ACTORS), true, 'mutant'); assert.equal(real.promptAnswered(i, ACTORS), false);
  }));
});
