// Ported from <upstream> scripts/ops/__tests__/recenzent-po-reportu.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the pure functions only (T2v3).
// The snapshot tests (recenzentCandidates, Routine text) belong to the Dispečer (→ T2l). Owner = trust.actors (`actors`); marks are plain test data.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { reportAnswersFix, chatDecisionAnswers } from '#core/approval/recenzent-retry.mjs';

const H = 'c'.repeat(40);
const OWNER = 'acme-owner';
const actors = [OWNER];
const owner = (id, body, at) => ({ id, user: { login: OWNER }, body, created_at: at });
const fix = owner(102, `## RECENZE — oprav\n- doplň důkaz\n<!-- recenzent:${H} -->`, '2026-11-21T09:22:00Z');
const opravarReport = owner(103, '## REPORT pro Chat — Opravář\n- npm run check zeleně', '2026-11-21T09:36:00Z');
const fixMark = '## RECENZE — oprav';
const needsChatMark = '## RECENZE — potřebuje Chat';

describe('reportAnswersFix', () => {
  test('true jen pro vlastníka, značku „oprav“ a novější REPORT', () => {
    assert.equal(reportAnswersFix({ last: fix, report: opravarReport, fixMark, actors }), true);
    assert.equal(reportAnswersFix({ last: fix, report: null, fixMark, actors }), false);
    assert.equal(reportAnswersFix({ last: null, report: opravarReport, fixMark, actors }), false);
    assert.equal(reportAnswersFix({ last: opravarReport, report: fix, fixMark, actors }), false);
    assert.equal(reportAnswersFix({ last: fix, report: { ...opravarReport, created_at: fix.created_at }, fixMark, actors }), false);
    assert.equal(reportAnswersFix({ last: { ...fix, user: { login: 'x' } }, report: opravarReport, fixMark, actors }), false);
    assert.equal(reportAnswersFix({ last: fix, report: opravarReport, fixMark: '', actors }), false);
  });
  test('reportAnswersFix je pravda přesně pro případ výjimky', () => {
    assert.equal(reportAnswersFix({ last: fix, report: opravarReport, fixMark, actors }), true);
    const approved = owner(108, `## RECENZE — schváleno (A)\n<!-- recenzent:${H} -->`, '2026-11-21T09:22:00Z');
    assert.equal(reportAnswersFix({ last: approved, report: opravarReport, fixMark, actors }), false);
    assert.equal(reportAnswersFix({ last: fix, report: { ...opravarReport, created_at: '2026-11-21T09:00:00Z' }, fixMark, actors }), false);
    assert.equal(reportAnswersFix({ last: fix, report: { ...opravarReport, user: { login: 'someone' } }, fixMark, actors }), false);
  });
});

test('T257: the REPORT of the Fixer by the bot of a session starts a new round, any other text of it or a review by it does not', () => {
  const BOT = 'github-actions[bot]', by = (c, login) => ({ ...c, user: { login } });
  assert.equal(reportAnswersFix({ last: fix, report: by(opravarReport, BOT), fixMark, actors, byFixerBot: true }), true);
  assert.equal(reportAnswersFix({ last: fix, report: by(opravarReport, BOT), fixMark, actors }), false);
  assert.equal(reportAnswersFix({ last: fix, report: by({ ...opravarReport, body: '## REPORT pro Chat\nhotovo' }, BOT), fixMark, actors, byFixerBot: true }), false);
  assert.equal(reportAnswersFix({ last: by(fix, BOT), report: by(opravarReport, BOT), fixMark, actors, byFixerBot: true }), false);
});

describe('chatDecisionAnswers — Rozhodnutí Chatu po „potřebuje Chat“ (#1630)', () => {
  const needs = owner(201, `## RECENZE — potřebuje Chat\n- bod\n<!-- recenzent:${H} -->`, '2026-11-23T10:30:00Z');
  const decision = owner(202, '## Rozhodnutí Chatu\n- rozsah OK', '2026-11-23T11:00:00Z');
  const approved = owner(203, `## RECENZE — schváleno (A)\n<!-- recenzent:${H} -->`, '2026-11-23T10:30:00Z');
  test('c) rozhodnutí od cizího autora → žádný kandidát (mutace: bez kontroly autora by prošlo)', () => {
    const foreign = { ...decision, user: { login: 'someone' } };
    assert.equal(chatDecisionAnswers({ last: needs, decision: foreign, needsChatMark, actors }), false);
  });
  test('čistá funkce: jen potřebuje Chat + rozhodnutí; jiná recenze nebo prázdná značka → false', () => {
    assert.equal(chatDecisionAnswers({ last: needs, decision, needsChatMark, actors }), true);
    assert.equal(chatDecisionAnswers({ last: approved, decision, needsChatMark, actors }), false);
    assert.equal(chatDecisionAnswers({ last: needs, decision: null, needsChatMark, actors }), false);
    assert.equal(chatDecisionAnswers({ last: needs, decision: owner(205, 'text', '2026-11-23T11:00:00Z'), needsChatMark, actors }), false);
    assert.equal(chatDecisionAnswers({ last: needs, decision, needsChatMark: '', actors }), false);
    assert.equal(chatDecisionAnswers({ last: needs, decision: { ...decision, created_at: needs.created_at }, needsChatMark, actors }), false);
  });
});

// Port tests (T2v3): empty / missing trust.actors = nobody is recognised.
test('port: prázdné trust.actors → retry ani rozhodnutí Chatu nikoho neuzná', () => {
  const needs = owner(201, '## RECENZE — potřebuje Chat', '2026-11-23T10:30:00Z');
  const decision = owner(202, '## Rozhodnutí Chatu', '2026-11-23T11:00:00Z');
  for (const a of [[], undefined, null, 'acme-owner', {}]) {
    assert.equal(reportAnswersFix({ last: fix, report: opravarReport, fixMark, actors: a }), false, JSON.stringify(a));
    assert.equal(chatDecisionAnswers({ last: needs, decision, needsChatMark, actors: a }), false, JSON.stringify(a));
  }
  assert.equal(chatDecisionAnswers({ last: needs, decision, needsChatMark, actors }), true, 'sebetest');
});
