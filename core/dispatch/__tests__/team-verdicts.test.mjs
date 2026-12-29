// T8h: team verdicts — conflict of two actors, assignee lock, one-actor parity, attacker cases.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { teamView } from '../team-verdicts.mjs';
import { exactChatOks, labelProblems } from '../dispatch-label.mjs';
import { chatCandidates } from '../dispatch-chat.mjs';
import { emit } from '#core/protocol/tokens.mjs';

const H = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const ACTORS = ['anna', 'petr'];
const HEAD_DATE = '2026-12-11T10:00:00Z';
const at = (min) => new Date(Date.parse(HEAD_DATE) + min * 60_000).toISOString();
let id = 0;
const ok = (login, sha = H, min = 5) => ({ id: ++id, user: { login }, created_at: at(min), updated_at: at(min), body: `${emit('review.ok')} (Chat, riziko B)\n\n<!-- chat-ok:${sha} -->` });
const fix = (login, sha = H, min = 6) => ({ id: ++id, user: { login }, created_at: at(min), updated_at: at(min), body: `${emit('review.fix')}\n\n<!-- recenzent:${sha} -->` });
const needs = (login, sha = H, min = 6) => ({ id: ++id, user: { login }, created_at: at(min), updated_at: at(min), body: `${emit('review.needsChat')}\n\n<!-- recenzent:${sha} -->` });
const prOf = (comments, extra = {}) => ({ number: 7, draft: true, head: { sha: H, repoFull: 'o/r' }, headDate: HEAD_DATE, acceptShas: [H], comments, labels: [], assignees: [], issueAuthors: ['zadavatel'], ...extra });

describe('one actor / no conflict = unchanged', () => {
  test('a single actor: the very same object, even with OK and fix', () => {
    const pr = prOf([ok('anna'), fix('anna')]);
    assert.equal(teamView(pr, ['anna']).pr, pr);
    assert.equal(teamView(pr, ['anna', 'anna']).pr, pr);
    assert.equal(teamView(pr, []).pr, pr);
  });
  test('team without assignee and without conflict: the same object', () => {
    const pr = prOf([ok('anna'), ok('petr')]);
    const v = teamView(pr, ACTORS);
    assert.equal(v.pr, pr); assert.deepEqual(v.notes, []); assert.equal(v.conflict, false);
  });
  test('the same actor: OK then needs Chat is the existing retry flow, no conflict', () => {
    const pr = prOf([ok('anna'), needs('anna')]);
    assert.equal(teamView(pr, ACTORS).conflict, false);
    assert.equal(exactChatOks(teamView(pr, ACTORS).pr, ACTORS).length, 1);
  });
});

describe('conflict of verdicts', () => {
  for (const [name, neg] of [['fix', fix], ['needs Chat', needs]]) {
    test(`OK of one actor vs ${name} of another: the OK is neutralised, a note, in both orders`, () => {
      for (const comments of [[ok('anna'), neg('petr')], [neg('petr', H, 2), ok('anna', H, 9)]]) {
        const v = teamView(prOf(comments), ACTORS);
        assert.equal(v.conflict, true);
        assert.equal(exactChatOks(v.pr, ACTORS).length, 0);
        assert.equal(v.notes[0].kind, 'konflikt-verdiktu');
        assert.match(v.notes[0].text, /^#7: .*anna, petr/);
      }
    });
  }
  test('the assignee is named in the note, an assignee does not turn a conflict into a pass', () => {
    const v = teamView(prOf([ok('anna'), fix('petr')], { assignees: ['anna'] }), ACTORS);
    assert.equal(v.conflict, true);
    assert.equal(exactChatOks(v.pr, ACTORS).length, 0);
    assert.match(v.notes.find((n) => n.kind === 'konflikt-verdiktu').text, /anna\)$/);
  });
  test('attacker: an old verdict (mark of another head), a bot, a non-actor and a comment before the head do not create or hide a conflict', () => {
    const pr = prOf([ok('anna'), fix('petr', OLD), fix('mallory'), fix('github-actions[bot]'), ok('petr', H, -5)]);
    const v = teamView(pr, ACTORS);
    assert.equal(v.conflict, false);
    assert.equal(exactChatOks(v.pr, ACTORS).length, 1);
  });
  test('attacker: an edited comment counts by its CURRENT body (OK edited into fix = fix)', () => {
    const edited = { ...ok('petr'), body: `${emit('review.fix')}\n\n<!-- recenzent:${H} -->`, updated_at: at(30) };
    const v = teamView(prOf([ok('anna'), edited]), ACTORS);
    assert.equal(v.conflict, true);
  });
  test('attacker: a verdict mark pasted into a comment of the wrong shape (not at the start) is no verdict', () => {
    const quote = { id: ++id, user: { login: 'petr' }, created_at: at(6), body: `> ${emit('review.fix')}\n<!-- recenzent:${H} -->` };
    assert.equal(teamView(prOf([ok('anna'), quote]), ACTORS).conflict, false);
  });
  test('a team of one person (two names, one login written twice) has no conflict', () => {
    assert.equal(teamView(prOf([ok('anna'), fix('anna')]), ['anna', 'anna']).conflict, false);
  });
});

describe('assignee as a lock', () => {
  test('the OK of a non-assignee does not count, the OK of the assignee does', () => {
    const pr = prOf([ok('petr'), ok('anna')], { assignees: ['anna'] });
    const v = teamView(pr, ACTORS);
    assert.deepEqual(exactChatOks(v.pr, ACTORS).map((c) => c.user.login), ['anna']);
    assert.equal(v.notes[0].kind, 'verdikt-cizi-assignee');
  });
  test('only the OK of a non-assignee: no valid OK at all', () => {
    const v = teamView(prOf([ok('petr')], { assignees: ['anna'] }), ACTORS);
    assert.equal(exactChatOks(v.pr, ACTORS).length, 0);
  });
  test('a negative verdict of a non-assignee still counts (never weaker than today)', () => {
    const v = teamView(prOf([ok('anna'), fix('petr')], { assignees: ['anna'] }), ACTORS);
    assert.ok(v.pr.comments.some((c) => c.user.login === 'petr'));
  });
  test('attacker: assigning a non-actor (a bot, a stranger) does not lock anyone out; unassigned = today', () => {
    for (const assignees of [[], ['mallory'], ['copilot-swe-agent[bot]']]) {
      const pr = prOf([ok('petr')], { assignees });
      assert.equal(teamView(pr, ACTORS).pr, pr);
    }
  });
  test('attacker: a login with a shape that is not GitHub (text injected as login) shows as ? in the note', () => {
    const v = teamView(prOf([ok('petr')], { assignees: ['anna'] }), ['anna', 'petr', 'x y\n## STOP']);
    assert.ok(v.notes.every((n) => !/STOP/.test(n.text)));
  });
  test('the Dispatcher own comments (label, approved) of any actor are never dropped', () => {
    const own = { id: ++id, user: { login: 'petr' }, created_at: at(7), body: `${emit('review.labelled')} (chat-ok)\n\n<!-- dispecer-stitek:${H} -->` };
    const v = teamView(prOf([ok('petr'), own], { assignees: ['anna'] }), ACTORS);
    assert.ok(v.pr.comments.includes(own));
  });
});

describe('wiring: label and Hlídka', () => {
  const repair = { labels: { needsHuman: 'needs-human', needsRebase: 'needs-rebase' }, recenzent: { fixMark: emit('review.fix'), needsChatMark: emit('review.needsChat'), reportMark: emit('heading.report'), reviewShaContext: 'release-train/review-sha' } };
  const labels = { ready: 'ready-to-ship', blocked: 'blocked' };
  const full = (comments, extra) => prOf(comments, { risk: 'B', body: 'Refs #1', files: ['core/x.mjs'], labelScope: { status: 'ok' }, docsVerify: { success: true }, prTests: { success: true }, ...extra });
  const problems = (pr, actors = ACTORS) => labelProblems(pr, { repair, labels, repo: 'o/r', actors, opusOnly: ['functions/**'] });

  test('label: a valid OK of the assignee gives no problem; a conflict / foreign OK gives a problem', () => {
    assert.deepEqual(problems(full([ok('anna')], { assignees: ['anna'] })), []);
    assert.ok(problems(full([ok('anna'), needs('petr')])).includes('konflikt-verdiktu'));
    assert.ok(problems(full([ok('petr')], { assignees: ['anna'] })).includes('bez platné značky Chatu pro přesnou hlavu'));
  });
  test('label: one actor behaves as before (OK then needs Chat of the same actor gives no new problem)', () => {
    assert.deepEqual(problems(full([ok('anna')]), ['anna']), []);
    assert.deepEqual(problems(full([ok('anna'), needs('anna')]), ['anna']), []);
  });
  test('Hlídka: a conflict starts nothing and returns the note; without it the cue (c) of one actor works as before', () => {
    const base = { prs: [], issues: [], repo: 'o/r', now: new Date(at(120)) };
    const conflict = chatCandidates({ ...base, prs: [full([ok('anna'), needs('petr', H, 10)], { user: 'anna', acceptShas: [H] })] }, { cfg: {}, repair, actors: ACTORS });
    assert.deepEqual(conflict.candidates, []);
    assert.equal(conflict.notes[0].kind, 'konflikt-verdiktu');
    const single = chatCandidates({ ...base, prs: [full([ok('anna'), needs('anna', H, 10)], { user: 'anna' })] }, { cfg: {}, repair, actors: ['anna'] });
    assert.equal(single.candidates.length, 1);
    assert.deepEqual(single.notes, []);
  });
});
