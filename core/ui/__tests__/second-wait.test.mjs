// T252 (#1563): the overview says that a change waits for the second AI and since when, or that there was no second look. OFFLINE: made-up comments, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDONS } from '#core/addons/catalog.mjs';
import { SERVICES } from '#core/approval/second-review-accounts.mjs';
import { CLAUDE_SIGNATURE } from '#core/init/ai-text.mjs';
import { buildPulpit } from '../pulpit.mjs';
import { validateStatus } from '../status.mjs';
import { render } from '../render.mjs';
import { whenText } from '../second-wait.mjs';
import { sampleStatus } from './fixture.mjs';

const SHA = 'a'.repeat(40), BOT = SERVICES.codex.account;
const BUILT = ADDONS.map((a) => (a.id === 'second-ai-review' ? { ...a, state: 'zkouska' } : a));
const at = (min) => new Date(Date.UTC(2026, 11, 28, 9, 10 + min));
const by = (login, body, min) => ({ user: { login }, body, created_at: at(min).toISOString(), updated_at: at(min).toISOString() });
const ask = (login = 'owner', sha = SHA) => by(login, `@codex review\n<!-- teamwain-second-review v1 head=${sha} -->`, 0);
const verdict = (min, row = '') => by('owner', `## RECENZE — schváleno (riziko A)\n\n| 1. Rozsah | ✅ |\n${row}\n${CLAUDE_SIGNATURE}\n<!-- recenzent:${SHA} -->`, min);
const answer = (min) => ({ id: 1, user: { login: BOT }, commit_id: SHA, state: 'COMMENTED', submitted_at: at(min).toISOString(), body: 'Off by one' });

/** The overview of one change; returns `{ pulpit, cs, asked }` (the Czech sentence, the addresses read). */
async function look(comments, { min = 10, reviews = [], addons = BUILT, timezone = 'Europe/Prague' } = {}) {
  const asked = [];
  const api = async (m, p) => {
    asked.push(p);
    if (/\/pulls\/13$/.test(p)) return { html_url: 'https://github.com/acme/demo/pull/13', head: { sha: SHA }, changed_files: 3, user: { login: 'owner', type: 'User' } };
    if (/\/issues\/13\/comments/.test(p)) return comments;
    if (/\/pulls\/13\/reviews/.test(p)) { if (reviews === null) throw new Error('403'); return reviews; }
    return [];
  };
  const config = { project: { timezone }, trust: { actors: ['owner'] }, addons: { 'second-ai-review': true }, review: { second: { provider: 'codex' } } };
  const pulpit = await buildPulpit({ api, repo: 'acme/demo', root: '/nonexistent', config, activity: [{ kind: 'pr', number: 13, status: 'review' }], lang: 'cs', now: at(min), addons });
  return { pulpit, asked, cs: pulpit.approvals[0].changes.cs.text };
}
const PLAIN = 'Tahle změna se týká 3 souborů.';
const WAITS = `${PLAIN} Druhý pohled: čeká na druhou AI od 28. 12. 10:10.`;
const MISSED = `${PLAIN} Druhý pohled neproběhl: druhá AI neodpověděla včas.`;

test('waiting: the sentence with the time, in three languages, on the page and in a valid document', async () => {
  const { pulpit, cs } = await look([ask()]);
  assert.equal(cs, WAITS);
  assert.ok(pulpit.approvals[0].changes.en.text.endsWith('Second look: waiting for the second AI since 28/12, 10:10.'));
  assert.ok(pulpit.approvals[0].changes.de.text.endsWith('Zweiter Blick: wartet seit 28.12., 10:10 auf die zweite KI.'));
  const status = { ...sampleStatus(), pulpit };
  assert.deepEqual(validateStatus(status), []);
  assert.ok(render(status, 'cs').includes('čeká na druhou AI od 28. 12. 10:10'));
  assert.ok(!JSON.stringify(pulpit).includes('codex'));
});

test('the time ran out: it says there was no second look, before the review and after it', async () => {
  assert.equal((await look([ask()], { min: 119 })).cs, WAITS);
  assert.equal((await look([ask()], { min: 120 })).cs, MISSED);
  assert.equal((await look([ask(), verdict(130)], { min: 200 })).cs, MISSED);
});

test('nothing is said when it is not so: an answer, an earlier review, a review with the row, a stranger, another version', async () => {
  for (const [comments, o] of [[[]], [[ask()], { reviews: [answer(5)] }], [[ask(), by(BOT, 'Off by one', 5)]], [[ask(), verdict(20)]], [[ask(), verdict(20)], { min: 200 }],
    [[ask(), verdict(130, '| Druhý pohled: ChatGPT, výtek 1, platilo 1 | |')], { min: 200 }], [[ask('stranger')]], [[ask('owner', 'b'.repeat(40))]]]) assert.equal((await look(comments, o)).cs, PLAIN);
});

test('what cannot be read whole is left out', async () => {
  assert.equal((await look([ask()], { reviews: null })).cs, PLAIN);
  assert.equal((await look([ask()], { reviews: Array(100).fill({}) })).cs, PLAIN);
  assert.equal((await look([ask(), ...Array(99).fill(by('owner', 'x', 1))])).cs, PLAIN);
});

test('switched off (the real catalog): the overview is as before and GitHub is not asked for the reviews', async () => {
  const off = await look([ask()], { addons: ADDONS });
  const none = await look([], { addons: ADDONS });
  assert.deepEqual([off.pulpit, off.asked], [none.pulpit, none.asked]);
  assert.ok(!off.asked.some((p) => /pulls\/13\/(reviews|comments)/.test(p)));
});

test('an unknown or missing zone is UTC and says so', () => {
  assert.equal(whenText(at(0).getTime(), 'Mars/Base', 'cs'), '28. 12. 09:10 UTC');
  assert.equal(whenText(at(0).getTime(), undefined, 'en'), '28/12, 09:10 UTC');
});
