// T12d (#268): the AI limit state (429 -> resting with a time, 401 -> token, nothing -> running), the human sentence, the card of status.json and the page. OFFLINE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aiLimitState, appendLedgerEntry } from '#core/dispatch/dispatch-ledger.mjs';
import { humanAiLimit } from '#core/human/ai-limit.mjs';
import { AI_LIMITS_URL, aiCard, aiProblems, buildAi } from '../ai-limit.mjs';
import { validateStatus } from '../status.mjs';
import { render } from '../render.mjs';
import { sampleStatus } from './fixture.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');
const live = (o) => ({ ts: '2026-12-13T11:00:00Z', mode: 'live', routine: 'implementator', http: 200, ...o });

test('no evidence -> unknown (never a false running); a successful last live call -> running (T12d2, #305)', () => {
  assert.deepEqual(aiLimitState([], { now: NOW }), { state: 'unknown', resumeAt: null });
  assert.equal(aiLimitState([{ ...live({}), mode: 'shadow' }], { now: NOW }).state, 'unknown');
  assert.equal(aiLimitState([live({ http: undefined })], { now: NOW }).state, 'unknown');
  assert.equal(aiLimitState([live({ http: 500 })], { now: NOW }).state, 'unknown');
  assert.equal(aiLimitState([live({ http: 429, retryAfterTs: '2026-12-13T11:30:00Z' })], { now: NOW }).state, 'unknown'); // expired 429 alone proves nothing
  assert.deepEqual(aiLimitState([live({})], { now: NOW }), { state: 'running', resumeAt: null });
});

test('429 with a future retryAfterTs -> resting with the time; a later good call ends it; shadow entries are ignored', () => {
  const r = aiLimitState([live({ http: 429, retryAfterTs: '2026-12-13T14:05:00Z' })], { now: NOW });
  assert.deepEqual(r, { state: 'resting', resumeAt: '2026-12-13T14:05:00.000Z' });
  assert.equal(aiLimitState([live({ http: 429, retryAfterTs: '2026-12-13T14:05:00Z' }), live({ ts: '2026-12-13T11:50:00Z' })], { now: NOW }).state, 'running');
  assert.equal(aiLimitState([{ ...live({ http: 429, retryAfterTs: '2026-12-13T14:05:00Z' }), mode: 'shadow' }], { now: NOW }).state, 'unknown');
  const two = [live({ http: 429, retryAfterTs: '2026-12-13T13:00:00Z' }), live({ routine: 'recenzent', http: 429, retryAfterTs: '2026-12-13T15:00:00Z' })];
  assert.equal(aiLimitState(two, { now: NOW }).resumeAt, '2026-12-13T15:00:00.000Z');
});

test('401 / 403 -> token (wins over a limit of another Routine); each account is judged on its own', () => {
  assert.equal(aiLimitState([live({ http: 401 })], { now: NOW }).state, 'token');
  assert.equal(aiLimitState([live({ http: 429, retryAfterTs: '2026-12-13T14:00:00Z' }), live({ routine: 'recenzent', http: 403 })], { now: NOW }).state, 'token');
  const accounts = [live({ ucet: 'a', http: 401 }), live({ ucet: 'a', http: 200, ts: '2026-12-13T11:30:00Z' }), live({ ucet: 'b', http: 200 })];
  assert.equal(aiLimitState(accounts, { now: NOW }).state, 'running');
});

test('human sentences in en + cs + de through t(): the time as HH:MM UTC, no raw key left; unknown sentence per language', () => {
  assert.equal(humanAiLimit({ state: 'unknown' }, 'cs').text, 'Stav AI tady nevidím – podívejte se do Actions › Dispatcher tick, nebo spusťte `teamwain ui`.');
  assert.match(humanAiLimit({ state: 'unknown' }, 'en').text, /can't see the AI state.*Dispatcher tick.*`teamwain ui`/);
  assert.match(humanAiLimit({ state: 'unknown' }, 'de').text, /KI-Status.*Dispatcher tick.*`teamwain ui`/);
  assert.equal(humanAiLimit({ state: 'resting', resumeAt: '2026-12-13T14:05:00.000Z' }, 'cs').text, 'AI odpočívá (limit), pokračuje přibližně v 14:05 UTC.');
  assert.match(humanAiLimit({ state: 'resting', resumeAt: '2026-12-13T14:05:00.000Z' }, 'en').text, /resting.*14:05 UTC/);
  assert.match(humanAiLimit({ state: 'resting', resumeAt: null }, 'en').text, /continues later/);
  assert.match(humanAiLimit({ state: 'token' }, 'cs').text, /token/);
  for (const l of ['en', 'cs', 'de']) for (const s of ['running', 'resting', 'token', 'unknown']) assert.doesNotMatch(humanAiLimit({ state: s, resumeAt: '2026-12-13T14:05:00Z' }, l).text, /human\.ai/);
});

test('buildAi reads the ledger of the project: null without Routines; 429 -> resting; nothing in the card but state, time, text, url', () => {
  const root = mkdtempSync(join(tmpdir(), 'ai-limit-'));
  const config = {};
  assert.equal(buildAi({ profile: { sessions: 'none' }, config, root, now: NOW }), null);
  const prof = { sessions: 'claude-routines', repo: 'o/r' };
  const none = buildAi({ profile: prof, config, root, now: NOW }); // no ledger file yet
  assert.equal(none.state, 'unknown');
  assert.equal(none.actionsUrl, 'https://github.com/o/r/actions/workflows/dispatch-tick.yml');
  assert.deepEqual(validateStatus({ ...sampleStatus(), ai: none }), []);
  mkdirSync(join(root, '.teamwain/state'), { recursive: true });
  appendLedgerEntry(join(root, '.teamwain/state/dispatch-ledger.jsonl'), live({ http: 429, retryAfterTs: '2026-12-13T14:05:00Z', key: 'implementator:12:abc', sessionUrl: 'https://claude.ai/code/session_x', error: 'Bearer abc' }));
  const card = buildAi({ profile: { sessions: 'claude-routines' }, config, root, now: NOW });
  assert.equal(card.state, 'resting');
  assert.deepEqual(Object.keys(card).sort(), ['resumeAt', 'state', 'text', 'url']);
  assert.equal(card.url, AI_LIMITS_URL);
  assert.ok(!/session_x|implementator|Bearer/.test(JSON.stringify(card)));
  writeFileSync(join(root, '.teamwain/state/dispatch-ledger.jsonl'), 'not json\n'); // an unreadable line = no data
  assert.equal(buildAi({ profile: prof, config, root, now: NOW }).state, 'unknown');
  writeFileSync(join(root, '.teamwain/state/dispatch-ledger.jsonl'), ''); // an empty file = no evidence
  assert.equal(buildAi({ profile: prof, config, root, now: NOW }).state, 'unknown');
  appendLedgerEntry(join(root, '.teamwain/state/dispatch-ledger.jsonl'), live({})); // a successful live call = evidence
  const ok = buildAi({ profile: prof, config, root, now: NOW });
  assert.equal(ok.state, 'running');
  assert.ok(!('actionsUrl' in ok));
});

test('schema: ai is optional / null; a valid card passes; unknown field, bad state, http link and a token-like text are refused', () => {
  const base = sampleStatus();
  assert.deepEqual(validateStatus(base), []);
  assert.deepEqual(validateStatus({ ...base, ai: null }), []);
  const card = aiCard({ state: 'resting', resumeAt: '2026-12-13T14:05:00.000Z' });
  assert.deepEqual(validateStatus({ ...base, ai: card }), []);
  assert.ok(aiProblems({ ai: { ...card, extra: 1 } }).some((p) => /unknown field extra/.test(p)));
  assert.ok(aiProblems({ ai: { ...card, state: 'sleeping' } }).length > 0);
  assert.ok(aiProblems({ ai: { ...card, url: 'http://x.example/' } }).length > 0);
  assert.ok(aiProblems({ ai: { ...aiCard({ state: 'unknown' }, 'o/r'), actionsUrl: 'http://x.example/' } }).length > 0);
  assert.ok(validateStatus({ ...base, ai: { ...card, text: { en: { text: 'sk-ant-abc' }, cs: { text: 'x' } } } }).length > 0);
});

test('page: the AI card in en + cs with one link to the limits; no card for an older document; a javascript link is dropped', () => {
  for (const [state, sentence] of [['resting', /14:05 UTC/], ['token', /token/i], ['running', /./], ['unknown', /teamwain ui/]]) {
    const ai = aiCard({ state, resumeAt: state === 'resting' ? '2026-12-13T14:05:00.000Z' : null }, 'o/r');
    for (const lang of ['en', 'cs', 'de']) {
      const html = render({ ...sampleStatus(), ai }, lang);
      const card = /<div class="card ai ai-[a-z]+" id="ai">.*?<\/div>/s.exec(html)?.[0] ?? '';
      assert.match(card, sentence, `${state} ${lang}`);
      const expected = state === 'unknown' ? [ai.actionsUrl, AI_LIMITS_URL] : [AI_LIMITS_URL];
      assert.deepEqual([...card.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), expected);
      assert.doesNotMatch(card, /<form|<input|onclick/i);
    }
  }
  assert.doesNotMatch(render(sampleStatus(), 'en'), /id="ai"/);
  assert.doesNotMatch(render({ ...sampleStatus(), ai: { ...aiCard({ state: 'token' }), url: 'javascript:alert(1)' } }, 'en'), /javascript:/);
});
