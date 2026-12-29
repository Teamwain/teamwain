// T267 (#1604): an edited chat-ok never counts for the Dispatcher, not even with one trusted account; an edited finding still stops the change.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chatOksForHead } from '../head-facts.mjs';
import { labelProblems, scopeAccepted } from '../dispatch-label.mjs';
import { recenzentCandidates } from '../dispatch-work.mjs';
import { chatCandidates } from '../dispatch-chat.mjs';
import { buildFacts } from '../bin/hlidka-fakta.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { ACTORS, OWNER, REPO, gateRisk, labels, loadDispatch, repair } from './work-helpers.mjs';

const H = 'a'.repeat(40);
const T = (min) => `2026-11-10T09:${String(min).padStart(2, '0')}:00Z`;
const c = (body, min, edited) => ({ id: min, user: { login: OWNER }, body, created_at: T(min), updated_at: T(edited ?? min) });
const report = c('## REPORT pro Chat\nx', 1);
const ok = (min, edited) => c(`## RECENZE — OK (Chat, riziko B)\n<!-- chat-ok:${H} -->\n<!-- scope-accepted:deploy/x.json -->`, min, edited);
const fix = (min, edited) => c(`${repair.recenzent.fixMark}\n<!-- recenzent:${H} -->`, min, edited);
const pr = (...comments) => ({
  number: 9, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, headDate: '2026-11-10T08:00:00Z', acceptShas: [H], files: ['src/a.ts'], risk: 'B', statuses: [],
  labelScope: { status: 'outside', outside: ['deploy/x.json'] }, docsVerify: { success: true }, prTests: { success: true }, comments,
});
const problems = (p) => labelProblems(p, { repair, labels, repo: REPO, actors: ACTORS });
const reviewer = (p) => recenzentCandidates({ now: new Date('2026-11-10T10:00:00Z'), repo: REPO, issues: [], closedOrMerged: new Set(), prs: [p], recentPrs: [], captain: { readyCount: 0 } },
  { repair, labels, train: { riskB: { mode: 'tap' } }, gateRisk, actors: ACTORS });

describe('T267: an edited chat-ok and the Dispatcher, one trusted account', () => {
  test('never edited: counts, accepts the scope and brings the label (as before)', () => {
    assert.equal(ACTORS.length, 1);
    const p = pr(report, ok(10));
    assert.equal(chatOksForHead(p, ACTORS).length, 1);
    assert.deepEqual(scopeAccepted(p, ACTORS), ['deploy/x.json']);
    assert.deepEqual(problems(p), []);
    assert.equal(reviewer(p).candidates.length, 1);
  });
  test('edited: no approval, no accepted scope, no label, no reviewer of risk B', () => {
    const p = pr(report, ok(10, 20));
    assert.deepEqual(chatOksForHead(p, ACTORS), []);
    assert.deepEqual(scopeAccepted(p, ACTORS), []);
    assert.ok(problems(p).some((x) => /bez platné značky Chatu/.test(x)));
    const r = reviewer(p);
    assert.deepEqual(r.candidates, []);
    assert.deepEqual(r.notes.map((n) => n.kind), ['ceka-na-chat']);
  });
  test('edited and then a new one: the label is given; a mark of a stranger or one edited later is still suspicious', () => {
    assert.deepEqual(problems(pr(report, ok(10, 20), ok(30))), []);
    const suspect = (...list) => problems(pr(report, ...list)).some((x) => /podezření/.test(x));
    assert.equal(suspect(ok(10, 20)), true, 'nothing has replaced it yet');
    assert.equal(suspect(ok(10), ok(30, 40)), true, 'the edited one is the newer');
    assert.equal(suspect({ ...ok(10, 20), user: { login: 'stranger' } }, ok(30)), true);
    assert.equal(suspect(c(`x <!-- chat-ok:${H} -->`, 10, 20), ok(30)), true, 'no review at all');
  });
  test('a new comment after the edited one counts: the reviewer takes the change over', () => {
    const p = pr(report, ok(10, 20), ok(30));
    assert.deepEqual(chatOksForHead(p, ACTORS).map((x) => x.id), [30]);
    assert.equal(reviewer(p).candidates.length, 1);
  });
  test('an edited finding still stops the label, also next to a valid chat-ok', () => {
    assert.ok(problems(pr(report, ok(10), fix(20, 25))).some((x) => /oprav/.test(x)));
  });
  test('a comment without the time of the last change does not count (fail closed)', () => {
    const { updated_at: _, ...unknown } = ok(10);
    assert.deepEqual(chatOksForHead(pr(report, unknown), ACTORS), []);
  });
});

describe('T267: the Chat watch after an edited OK', () => {
  const NOW = new Date('2026-11-10T12:00:00Z');
  const watched = (list, over = {}) => ({ ...pr(...list), user: OWNER, ...over });
  const keyOf = (list, over) => chatCandidates({ now: NOW, repo: REPO, prs: [watched(list, over)] }, { cfg: loadDispatch(), repair, now: NOW, actors: ACTORS }).candidates[0]?.keyPart ?? null;
  const verdict = (list, risk = 'B') => buildFacts({
    pull: { number: 9, body: 'Refs #1', head: { sha: H }, labels: [] }, real: { shas: [H], date: '2026-11-10T08:00:00Z' }, comments: list, risk, now: NOW, actors: ACTORS,
    runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }], rawFiles: [], scope: { status: 'ok', outside: [] },
  }).verdict;
  const bare = (min) => c(repair.recenzent.fixMark, min);
  const needs = (min) => c(`## RECENZE — potřebuje Chat\n<!-- recenzent:${H} -->`, min);

  test('it wakes with a key of its own and reviews; a new clean OK ends it', () => {
    assert.equal(keyOf([report, ok(10)]), null);
    assert.equal(verdict([report, ok(10)]), 'nic');
    const edited = keyOf([report, ok(10, 20)]);
    assert.ok(edited);
    assert.notEqual(edited, keyOf([report]), 'the cue of the report was heard already');
    assert.notEqual(edited, keyOf([report, ok(10, 20), ok(30, 40)]), 'the next edited OK is a new cue');
    assert.equal(verdict([report, ok(10, 20)]), 'recenzovat');
    assert.equal(keyOf([report, ok(10, 20), ok(30)]), null);
    assert.equal(verdict([report, ok(10, 20), ok(30)]), 'nic');
  });
  test('a fresh edited OK does not hold the review back for half an hour', () => {
    const at = '2026-11-10T11:50:00Z';
    assert.equal(verdict([report, { ...ok(10), created_at: at, updated_at: '2026-11-10T11:55:00Z' }]), 'recenzovat');
  });
  test('a finding after the report still counts as the review, with or without an edited OK behind it', () => {
    for (const list of [[report, fix(10)], [report, fix(10, 15)], [report, fix(10), ok(20, 25)]]) {
      assert.equal(keyOf(list), null);
      assert.equal(verdict(list), 'nic');
    }
  });
  test('a finding without its mark and a valid approval behind it: the watch does not wake again', () => {
    const again = c('## REPORT pro Chat\ny', 20);
    assert.ok(keyOf([report, bare(10)]));
    assert.equal(verdict([report, bare(10)]), 'doplnit-znacku');
    const approved = (min, edited) => c(`## RECENZE — schváleno (riziko A)\n<!-- recenzent:${H} -->`, min, edited);
    // `schváleno` stands in for the chat-ok only at risk A; an unknown risk is taken as B
    for (const [good, risk] of [[ok(30), 'B'], [ok(30), 'A'], [approved(30), 'A']]) {
      for (const list of [[report, bare(10), good], [report, bare(10), again, good]]) {
        assert.equal(keyOf(list, { risk }), null);
        assert.equal(verdict(list, risk), 'nic');
      }
    }
    for (const [bad, risk] of [[ok(30, 40), 'B'], [ok(30, 40), 'A'], [approved(30, 40), 'A'], [approved(30), 'B'], [approved(30), null]]) {
      for (const list of [[report, bare(10), bad], [report, bare(10), again, bad]]) {
        assert.ok(keyOf(list, { risk }));
        assert.equal(verdict(list, risk), 'doplnit-znacku');
      }
    }
    assert.notEqual(keyOf([report, bare(10), again, ok(30, 40)]), keyOf([report, bare(10), again]), 'a key of its own');
    assert.ok(keyOf([report, ok(5), bare(10)]), 'an approval in front of the finding does not cover it');
  });
  describe('another review behind the edited OK (risk B)', () => {
    const approved = (min) => c(`## RECENZE — schváleno (riziko A)\n<!-- recenzent:${H} -->`, min);
    const at = (list, iso) => chatCandidates({ now: new Date(iso), repo: REPO, prs: [watched(list)] }, { cfg: loadDispatch(), repair, now: new Date(iso), actors: ACTORS }).candidates[0]?.keyPart ?? null;
    // T267 round 3: no other kind of review stands in for the chat-ok, in front of the edited OK or behind it
    const HEADINGS = ['review.labelled', 'review.waitSha', 'review.dropped', 'review.riskB'];
    const other = (id, min, lang = 'cs') => c(`${emit(id, lang)}\n<!-- recenzent:${H} -->`, min);
    const cases = {
      ...Object.fromEntries(HEADINGS.flatMap((id) => [
        [`${id} behind`, [report, ok(10, 40), other(id, 20)]],
        [`${id} behind (en)`, [report, ok(10, 40), other(id, 20, 'en')]],
        [`${id} in front`, [report, other(id, 10), ok(20, 40)]],
      ])),
      'the label, taken off again': [report, ok(10, 40), other('review.labelled', 20), other('review.dropped', 30)],
      'needs Chat and then the label': [report, ok(10, 40), needs(20), other('review.labelled', 30)],
      'a heading nobody knows yet': [report, ok(10, 40), c('## RECENZE — něco nového', 20)],
      'needs Chat': [report, ok(10, 40), needs(20)],
      'needs Chat and a second edited OK': [report, ok(10, 40), needs(20), ok(30, 41)],
      'needs Chat in front of the edited OK': [report, needs(10), ok(20, 40)],
      approved: [report, ok(10, 40), approved(20)],
    };
    for (const [name, list] of Object.entries(cases)) {
      test(`${name}: the watch wakes, always with the same key, and a new clean OK ends it`, () => {
        const key = keyOf(list);
        assert.ok(key);
        for (const iso of ['2026-11-10T09:45:00Z', '2026-11-10T10:30:00Z', '2026-11-11T09:00:00Z']) assert.equal(at(list, iso), key);
        assert.equal(verdict(list), 'recenzovat');
        assert.equal(keyOf([...list, ok(50)]), null);
        assert.equal(verdict([...list, ok(50)]), 'nic');
        assert.equal(keyOf([...list, fix(50)]), null, 'a finding ends the waiting');
        assert.equal(verdict([...list, fix(50)]), 'nic');
      });
    }
    test('"needs Chat" heard before the OK was edited: the edit is a new cue', () => {
      assert.ok(keyOf([report, ok(10), needs(20)]));
      assert.notEqual(keyOf(cases['needs Chat']), keyOf([report, ok(10), needs(20)]));
    });
    test('a fresh "needs Chat" waits its ten minutes and does not wake the watch with another key', () => {
      assert.equal(at([report, ok(10, 12), needs(20)], '2026-11-10T09:25:00Z'), null);
    });
    test('a fresh approval does not hold the facts back: the watch was woken for them', () => {
      const t = '2026-11-10T11:55:00Z';
      assert.equal(verdict([report, ok(10, 20), { ...approved(30), created_at: t, updated_at: t }]), 'recenzovat');
    });
    test('without an edited OK, or at risk A, nothing changes; an edited OK of an older head does not count', () => {
      for (const list of [[report, needs(20)], [report, approved(20)], ...HEADINGS.map((id) => [report, other(id, 20)])]) {
        assert.equal(keyOf(list), null);
        assert.equal(verdict(list), 'nic');
        const old = { ...ok(10), created_at: '2026-11-10T07:00:00Z', updated_at: '2026-11-10T09:30:00Z' };
        assert.equal(keyOf([old, ...list]), null);
        assert.equal(verdict([old, ...list]), 'nic');
      }
      assert.equal(verdict(cases.approved, 'A'), 'nic');
      assert.equal(keyOf(cases.approved, { risk: 'A' }), null);
    });
  });
  test('"needs Chat" is not covered by an edited OK', () => {
    const list = [report, ok(10), needs(20), ok(30, 40)];
    assert.ok(keyOf(list));
    assert.notEqual(keyOf(list), keyOf([report, ok(10), needs(20)]));
    assert.equal(verdict(list), 'recenzovat');
    assert.equal(verdict([report, needs(20), ok(30, 40)], 'A'), 'upozornit-cloveka');
  });
});
