// T19a2 (#397): the answer of the person unblocks the idea (label `teamwain:ceka-na-info` goes away, the idea is a candidate again; "use defaults" sets a flag).
// Offline: the GitHub client is a fake that remembers the writes. Includes a mutation test (the trust.actors check removed from the source = the test fails).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitingAnswerPlan, waitingAnswerStep, zadavatelCandidates, zadavatelRiskStep } from '../dispatch-zadavatel.mjs';
import { wantsDefaults } from '../ready.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK, IDEA_LABEL, WAITING_LABEL } from '#core/human/constants.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, wq } from './work-helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const base = loadDispatch();
const cfg = { ...base, repo: REPO, routines: { ...base.routines, 'zadavatel-sonnet': { druh: 'zadavatel', model: 'sonnet', enabled: true } } };
const NOW = new Date('2026-12-15T12:00:00Z');
const at = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const note = (body, ago, id, login = OWNER, type = 'User') => ({ id, user: { login, type }, body, created_at: at(ago) });
const ASK = (ago = 50, id = 10) => note(`${IDEA_ASK_MARK}\nRozumím: seznam úkolů. Otázky: 1) Pro koho?`, ago, id);
const idea = (number, comments, over = {}) => ({ number, state: 'open', user: { login: OWNER }, labels: [{ name: IDEA_LABEL }, { name: WAITING_LABEL }, { name: 'extra' }], body: 'Chci seznam úkolů', comments, ...over });
const snapOf = (ideas) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs: [], ideas });
const labelNames = (i) => i.labels.map((l) => (typeof l === 'string' ? l : l.name));

/** Fake GitHub client: the current state of issues, the list of writes. */
function fakeGh(current, { failPut = false } = {}) {
  const calls = [];
  return {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      const n = Number(/issues\/(\d+)/.exec(path)?.[1]);
      if (method === 'GET') return current[n];
      if (failPut) { const e = new Error('x'); e.status = 403; throw e; }
      return {};
    },
  };
}
const writes = (gh) => gh.calls.filter((c) => c.method !== 'GET');

describe('waitingAnswerPlan', () => {
  test('answer of a trusted author after the question -> planned', () => {
    const plan = waitingAnswerPlan(snapOf([idea(5, [ASK(), note('Pro moji rodinu.', 40, 11)])]), { actors: ACTORS });
    assert.deepEqual(plan, [{ number: 5, useDefaults: false }]);
  });
  test('a stranger answers -> nothing', () => {
    assert.deepEqual(waitingAnswerPlan(snapOf([idea(5, [ASK(), note('Pro koho chceš', 40, 11, 'cizi')])]), { actors: ACTORS }), []);
  });
  test('a bot answers (even one listed in trust.actors) -> nothing', () => {
    const comments = [ASK(), note('automatický komentář', 40, 11, 'github-actions[bot]', 'Bot')];
    assert.deepEqual(waitingAnswerPlan(snapOf([idea(5, comments)]), { actors: [OWNER, 'github-actions[bot]'] }), []);
    assert.deepEqual(waitingAnswerPlan(snapOf([idea(5, [ASK(), note('x', 40, 11, OWNER, 'Bot')])]), { actors: ACTORS }), []);
  });
  test('a comment BEFORE the question is not an answer; no question at all -> nothing', () => {
    assert.deepEqual(waitingAnswerPlan(snapOf([idea(5, [note('Doplňuji: pro rodinu.', 90, 9), ASK(50, 10)])]), { actors: ACTORS }), []);
    assert.deepEqual(waitingAnswerPlan(snapOf([idea(5, [note('jen komentář', 90, 9)])]), { actors: ACTORS }), []);
  });
  test('without the waiting label, closed, PR, foreign idea, done mark, no actors -> nothing', () => {
    const answered = [ASK(), note('Pro rodinu.', 40, 11)];
    const lab = [{ name: IDEA_LABEL }];
    const list = [idea(1, answered, { labels: lab }), idea(2, answered, { state: 'closed' }), idea(3, answered, { pull_request: {} }), idea(4, answered, { user: { login: 'cizi' } }),
      idea(6, [ASK(), note('Pro rodinu.', 40, 11), note(`${IDEA_DONE_MARK}\nhotovo`, 30, 12)])];
    assert.deepEqual(waitingAnswerPlan(snapOf(list), { actors: ACTORS }), []);
    assert.deepEqual(waitingAnswerPlan(snapOf([idea(7, answered)]), { actors: [] }), []);
  });
  test('only the last question counts: an answer to the first question, then a second one -> waits again', () => {
    assert.deepEqual(waitingAnswerPlan(snapOf([idea(5, [ASK(90, 10), note('odpověď', 70, 11), ASK(50, 12)])]), { actors: ACTORS }), []);
  });
});

describe('waitingAnswerStep (live): the label goes away, nothing else', () => {
  const answered = () => idea(5, [ASK(), note('Pro moji rodinu.', 40, 11)]);
  test('the answer -> one PUT of the labels without the waiting one; the other labels stay; no comment', async () => {
    const i = answered();
    const gh = fakeGh({ 5: { number: 5, state: 'open', labels: [{ name: IDEA_LABEL }, { name: WAITING_LABEL }, { name: 'extra' }] } });
    const r = await waitingAnswerStep({ client: gh, snap: snapOf([i]), actors: ACTORS, write: true, lang: 'cs' });
    assert.deepEqual(writes(gh).map((c) => [c.method, c.path, c.body]), [['PUT', '/issues/5/labels', { labels: [IDEA_LABEL, 'extra'] }]]);
    assert.ok(!gh.calls.some((c) => c.path.includes('/comments')));
    assert.match(r.lines[0], /#5/);
    assert.ok(!labelNames(i).includes(WAITING_LABEL), 'the snapshot is updated for the same tick');
  });
  test('the idea is a candidate again (the same path as a new idea), the key carries the id of the answer', async () => {
    const snap = snapOf([answered()]);
    await waitingAnswerStep({ client: fakeGh({ 5: { number: 5, state: 'open', labels: [{ name: IDEA_LABEL }, { name: WAITING_LABEL }] } }), snap, actors: ACTORS, write: true });
    const c = zadavatelCandidates(snap, { cfg, actors: ACTORS }).candidates;
    assert.equal(c.length, 1);
    assert.deepEqual([c[0].druh, c[0].target], ['zadavatel', 5]);
    assert.match(c[0].keyPart, /^[0-9a-f]{16}:11$/);
    assert.equal(c[0].useDefaults, undefined);
  });
  test('idempotent: the second run (the label is gone) writes nothing and never asks again', async () => {
    const gh = fakeGh({ 5: { number: 5, state: 'open', labels: [{ name: IDEA_LABEL }] } });
    const snap = snapOf([answered()]);
    snap.ideas[0].labels = [{ name: IDEA_LABEL }];
    const r = await waitingAnswerStep({ client: gh, snap, actors: ACTORS, write: true });
    assert.deepEqual([r.lines, gh.calls], [[], []]);
  });
  test('the label vanished between the snapshot and the write (fresh read) -> no write', async () => {
    const gh = fakeGh({ 5: { number: 5, state: 'open', labels: [{ name: IDEA_LABEL }] } });
    const r = await waitingAnswerStep({ client: gh, snap: snapOf([answered()]), actors: ACTORS, write: true });
    assert.equal(writes(gh).length, 0); assert.deepEqual(r.lines, []);
  });
  test('shadow tick (write false) -> no call at all, a line only', async () => {
    const gh = fakeGh({});
    const r = await waitingAnswerStep({ client: gh, snap: snapOf([answered()]), actors: ACTORS, write: false });
    assert.equal(gh.calls.length, 0); assert.match(r.lines[0], /^stín: #5/);
  });
  test('a failed write -> a line with the HTTP code (no token, no text), the next tick tries again', async () => {
    const r = await waitingAnswerStep({ client: fakeGh({ 5: { number: 5, state: 'open', labels: [{ name: WAITING_LABEL }] } }, { failPut: true }), snap: snapOf([answered()]), actors: ACTORS, write: true });
    assert.match(r.lines[0], /#5.*HTTP 403/);
  });
  test('zadavatelRiskStep runs the step (the Dispatcher wiring needs no other change)', async () => {
    const gh = fakeGh({ 5: { number: 5, state: 'open', labels: [{ name: IDEA_LABEL }, { name: WAITING_LABEL }] } });
    const r = await zadavatelRiskStep({ client: gh, snap: snapOf([answered()]), wq, riskCfg: null, actors: ACTORS, write: true });
    assert.equal(writes(gh).filter((c) => c.path === '/issues/5/labels').length, 1);
    assert.ok(r.lines.some((l) => l.startsWith('#5')));
  });
});

describe('"use defaults"', () => {
  for (const [lang, text] of [['cs', 'Použij výchozí'], ['cs', 'použij výchozí odpovědi, díky'], ['en', 'Use defaults'], ['en', 'please use the defaults'], ['de', 'Verwende die Standardwerte'], ['de', 'Standardwerte verwenden']]) {
    test(`${lang}: "${text}" -> flag useDefaults on the candidate`, () => {
      const snap = snapOf([idea(5, [ASK(), note(text, 40, 11)])]);
      assert.deepEqual(waitingAnswerPlan(snap, { actors: ACTORS }), [{ number: 5, useDefaults: true }]);
      assert.equal(zadavatelCandidates(snap, { cfg, actors: ACTORS }).candidates[0].useDefaults, true);
    });
  }
  test('a real answer, a negation, a long text, a stranger saying it, a bot saying it -> no flag', () => {
    for (const text of ['Pro moji rodinu.', 'nepoužij výchozí', "don't use defaults", 'nicht die Standard verwenden', `Použij výchozí ${'a'.repeat(300)}`]) assert.equal(wantsDefaults(text), false, text);
    for (const comments of [[ASK(), note('Použij výchozí', 40, 11, 'cizi'), note('Pro rodinu.', 30, 12)], [ASK(), note('Použij výchozí', 40, 11, OWNER, 'Bot'), note('Pro rodinu.', 30, 12)]]) {
      assert.equal(zadavatelCandidates(snapOf([idea(5, comments)]), { cfg, actors: ACTORS }).candidates[0].useDefaults, undefined);
    }
  });
});

describe('mutation: without the trust.actors / bot check the tests above fail', () => {
  test('the check removed from the source -> a stranger and a bot unblock the idea', async () => {
    const src = readFileSync(join(HERE, '../dispatch-zadavatel.mjs'), 'utf8');
    const guard = "isActor(c?.user?.login, actors) && c?.user?.type !== 'Bot' && ![IDEA_ASK_MARK";
    assert.ok(src.includes(guard), 'the line of the check is there (the mutation targets it)');
    const copy = join(HERE, '../dispatch-zadavatel-mutant.tmp.mjs');
    writeFileSync(copy, src.replace(guard, 'true && ![IDEA_ASK_MARK'));
    try {
      const m = await import(pathToFileURL(copy).href);
      const stranger = snapOf([idea(5, [ASK(), note('Pro koho chceš', 40, 11, 'cizi')])]);
      const bot = snapOf([idea(6, [ASK(), note('x', 40, 11, OWNER, 'Bot')])]);
      assert.deepEqual(m.ideaAnswers(stranger.ideas[0], ACTORS).answered, true, 'mutant: a stranger counts as an answer');
      assert.deepEqual(m.ideaAnswers(bot.ideas[0], ACTORS).answered, true, 'mutant: a bot counts as an answer');
      const real = await import('../dispatch-zadavatel.mjs');
      assert.equal(real.ideaAnswers(stranger.ideas[0], ACTORS).answered, false);
      assert.equal(real.ideaAnswers(bot.ideas[0], ACTORS).answered, false);
    } finally { rmSync(copy, { force: true }); }
  });
});
