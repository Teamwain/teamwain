// T53 (#548): the pulpit card "AI has been idle since HH:MM" (only chat-task, only while behind the promise), its validation and the page. OFFLINE (fake read-only api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiStallProblems, buildAiStall } from '../ai-stall.mjs';
import { validateStatus } from '../status.mjs';
import { render } from '../render.mjs';
import { sampleStatus } from './fixture.mjs';

const NOW = new Date('2026-12-17T10:45:00Z');
const api = async (m, path) => {
  if (path.includes('/events')) return [{ event: 'labeled', label: { name: 'prompt:pripraveno' }, created_at: '2026-12-17T10:05:00Z' }];
  if (path.includes('labels=prompt%3Apripraveno')) return [{ number: 7 }];
  return [];
};
const cfg = (ai) => ({ project: { repo: 'acme/demo', language: 'cs', timezone: 'Europe/Prague' }, ...(ai ? { ai } : {}) });
const base = { api, repo: 'acme/demo', root: '/nonexistent', now: NOW, readFile: () => '{"minute":17,"usagePct":97}' };

test('chat-task + behind the promise -> the card with one sentence per language and the Routines link; it passes validateStatus', async () => {
  const card = await buildAiStall({ ...base, config: cfg({ mode: 'chat-task' }) });
  assert.equal(card.since, '2026-12-17T10:17:00.000Z');
  assert.match(card.text.cs.text, /AI stojí od 11:17/);
  assert.match(card.text.en.text, /idle since 11:17.*97%/);
  assert.match(card.text.de.text, /steht seit 11:17/);
  assert.equal(card.url, 'https://claude.ai/code/routines');
  assert.deepEqual(aiStallProblems({ aiStall: card }), []);
  assert.deepEqual(validateStatus({ ...sampleStatus(), aiStall: card }), []);
});

test('no card: another mode, a fresh run, an unreadable queue (never a false alarm)', async () => {
  assert.equal(await buildAiStall({ ...base, config: cfg({ mode: 'routines-api' }) }), null);
  assert.equal(await buildAiStall({ ...base, config: cfg() }), null);
  assert.equal(await buildAiStall({ ...base, config: cfg({ mode: 'chat-task' }), readFile: () => '{"minute":17,"lastRun":"2026-12-17T10:20:00Z"}' }), null);
  assert.equal(await buildAiStall({ ...base, config: cfg({ mode: 'chat-task' }), api: async () => { throw new Error('403'); } }), null);
});

test('validation: an older document without the card is valid; unknown fields, a bad time, a missing language or a non-https link are refused', async () => {
  const card = await buildAiStall({ ...base, config: cfg({ mode: 'chat-task' }) });
  assert.deepEqual(aiStallProblems({}), []);
  assert.deepEqual(aiStallProblems({ aiStall: null }), []);
  assert.ok(aiStallProblems({ aiStall: { ...card, extra: 1 } }).length);
  assert.ok(aiStallProblems({ aiStall: { ...card, since: 'soon' } }).length);
  assert.ok(aiStallProblems({ aiStall: { ...card, url: 'http://x.example' } }).length);
  assert.ok(aiStallProblems({ aiStall: { ...card, text: { en: card.text.en } } }).length);
});

test('the page shows the sentence and the Run now link in every language, and nothing without the card', async () => {
  const card = await buildAiStall({ ...base, config: cfg({ mode: 'chat-task' }) });
  for (const [lang, word] of [['cs', 'Run now'], ['en', 'Run now'], ['de', 'Run now']]) {
    const html = render({ ...sampleStatus(), aiStall: card }, lang);
    assert.match(html, /id="ai-stall"/);
    assert.ok(html.includes(card.text[lang].text.replace(/&/g, '&amp;')), lang);
    assert.ok(html.includes(word));
    assert.ok(html.includes('https://claude.ai/code/routines'));
  }
  assert.doesNotMatch(render(sampleStatus(), 'en'), /id="ai-stall"/);
});
