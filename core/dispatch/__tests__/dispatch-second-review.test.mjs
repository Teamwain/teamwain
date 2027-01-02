// T241 (#1535): a change that waits for the second AI starts no Reviewer until its time runs out; with the add-on off the choice of work is exactly as before.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDONS } from '#core/addons/catalog.mjs';
import { recenzentCandidates, secondWaitOf } from '../dispatch-recenzent.mjs';
import { ACTORS, OWNER, REPO, gateRisk, labels, repair } from './work-helpers.mjs';

const SHA = 'e'.repeat(40), OLD = 'a'.repeat(40);
const by = (login, body, at) => ({ user: { login }, body, created_at: at });
const report = by(OWNER, '## REPORT pro Chat\n- hotovo', '2026-11-10T09:00:00Z');
const markOf = (sha) => `<!-- teamwain-second-review v1 head=${sha} -->`;
const ask = ({ login = OWNER, sha = SHA, at = '2026-11-10T09:10:00Z', body = `@codex review\n${markOf(sha)}` } = {}) => by(login, body, at);
const pr = (comments, over = {}) => ({ number: 9, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-11-10T08:30:00Z', comments: [report, ...comments], files: ['src/a.ts'], risk: 'A', statuses: [], ...over });
const run = (prs, secondWait, now = '2026-11-10T10:00:00Z') => recenzentCandidates({ now: new Date(now), repo: REPO, issues: [], closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0 } },
  { repair, labels, train: { riskB: { mode: 'tap' } }, gateRisk, actors: ACTORS, ...(secondWait === undefined ? {} : { secondWait }) });

describe('the second AI and the choice of work', () => {
  test('off (also by default): a change with a request is chosen just like one without it', () => {
    const plain = run([pr([])], null);
    assert.equal(plain.candidates.length, 1);
    for (const wait of [null, undefined]) assert.deepEqual(run([pr([ask()])], wait), plain);
  });
  test('it waits only until the time runs out, and says so in a note', () => {
    const { candidates, notes } = run([pr([ask()])], 120);
    assert.deepEqual([candidates, notes.map((n) => n.kind)], [[], ['ceka-na-druhou-ai']]);
    assert.equal(run([pr([ask()])], 120, '2026-11-10T11:09:59Z').candidates.length, 0);
    assert.equal(run([pr([ask()])], 120, '2026-11-10T11:10:00Z').candidates.length, 1);
    assert.equal(run([pr([ask({ body: `@codex review\r\n${markOf(SHA)}\r\n` })])], 120).candidates.length, 0, 'Windows line ends');
  });
  test('it holds up no other change', () => {
    assert.deepEqual(run([pr([ask()]), pr([], { number: 10 })], 120).candidates.map((c) => c.target), [10]);
  });
  test('only the request itself counts: not another author, an older head, a quote or more text', () => {
    for (const c of [ask({ login: 'stranger' }), ask({ sha: OLD }), ask({ body: `> @codex review\n> ${markOf(SHA)}` }), ask({ body: `@codex review\n${markOf(SHA)}\nmore` }), ask({ body: markOf(SHA) }), ask({ at: 'x' })]) assert.equal(run([pr([c])], 120).candidates.length, 1, c.body);
  });
  test('a head that was reviewed already does not wait again', () => {
    const fix = by(OWNER, `## RECENZE — oprav\n<!-- recenzent:${SHA} -->`, '2026-11-10T09:20:00Z');
    assert.equal(run([pr([ask(), fix, by(OWNER, '## REPORT pro Chat — Opravář', '2026-11-10T09:30:00Z')])], 120).candidates.length, 1);
  });
});

test('the wait comes only from a running add-on; a bad number is the usual one', () => {
  const built = ADDONS.map((a) => (a.id === 'second-ai-review' ? { ...a, state: 'zkouska' } : a));
  const cfg = (waitMinutes, on = true) => ({ addons: { 'second-ai-review': on }, review: { second: { waitMinutes } } });
  assert.equal(secondWaitOf(cfg(60)), null, 'not built yet in the real catalog');
  for (const off of [{}, null, cfg(60, false), cfg(60, 'true')]) assert.equal(secondWaitOf(off, built), null);
  assert.deepEqual([30, 60, 720].map((n) => secondWaitOf(cfg(n), built)), [30, 60, 720]);
  assert.deepEqual([undefined, 0, 29, 721, 60.5, '60', Infinity].map((n) => secondWaitOf(cfg(n), built)), Array(7).fill(120));
  assert.equal(secondWaitOf({ addons: { 'second-ai-review': true } }, built), 120);
});
