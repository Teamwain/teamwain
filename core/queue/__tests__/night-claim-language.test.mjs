// T7r (#215): the spec-review lines (`Verdikt`, `Poslední zahrnutý komentář`) and the review / note headings are read in every language of the registry; cs stays as it was.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { reviewProblems } from '#core/queue/night-claim.mjs';
import { cfg, nightBody as body, review } from './parity-helpers.mjs';

const toEn = (t) => t.replace('## REVIZE ZADÁNÍ', '## TASK REVIEW').replace('Verdikt', 'Verdict').replace('Poslední zahrnutý komentář', 'Last included comment').replace('žádný', 'none');
const enCfg = { ...cfg, nightShift: { ...cfg.nightShift, reviewHeading: '## TASK REVIEW', reservationHeading: '## NIGHT reservation', noteHeading: '## NIGHT' } };
const r0 = review(body());

describe('spec review in en', () => {
  test('an en review with the en headings of the project data is valid', () => {
    assert.deepEqual(reviewProblems({ body: body(), comments: [{ ...r0, body: toEn(r0.body) }] }, enCfg), []);
  });
  test('an en review is read under cs data too (every language is accepted), a cs review under en data', () => {
    assert.deepEqual(reviewProblems({ body: body(), comments: [{ ...r0, body: toEn(r0.body) }] }, cfg), []);
    assert.deepEqual(reviewProblems({ body: body(), comments: [r0] }, enCfg), []);
  });
  test('an en review with a verdict other than OK, or without the last-included line, is refused', () => {
    const holes = { ...r0, body: toEn(r0.body).replace('**OK**', '**HOLES (2)**') };
    assert.equal(reviewProblems({ body: body(), comments: [holes] }, enCfg).length, 1);
    const noLine = { ...r0, body: toEn(r0.body).replace(/- Last included comment:.*\n/, '') };
    assert.ok(reviewProblems({ body: body(), comments: [noLine] }, enCfg).some((p) => p.includes('Poslední zahrnutý komentář')));
  });
  test('an owner comment `## NIGHT …` after the review does not invalidate it (the note heading in every language)', () => {
    const note = { id: 1100, author_association: 'OWNER', user: r0.user, created_at: '2026-10-21T10:10:00Z', updated_at: '2026-10-21T10:10:00Z', body: '## NIGHT reservation s1' };
    assert.deepEqual(reviewProblems({ body: body(), comments: [{ ...r0, body: toEn(r0.body) }, note] }, cfg), []);
  });
});
