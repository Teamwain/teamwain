// T240 (#1534): doctor on the second AI: silent while off, says who sees the code, warns when it could never help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, translator } from '#core/i18n/index.mjs';
import { CHECKS } from '../run.mjs';
import { checkSecondReview } from '../checks-second-review.mjs';

const BUILT = [{ id: 'second-ai-review', tier: 'team', state: 'hotovo' }];
const own = { provider: 'own', account: 'robot[bot]', say: 'look' };
const facts = (second, sessions = 'claude-routines', tr) => ({ tr, config: { trust: { actors: ['owner'] }, adapters: { sessions }, addons: { 'second-ai-review': true }, review: { second } } });
const levels = (...a) => checkSecondReview(facts(...a), BUILT).map((f) => f.level);

test('registered, and silent with the catalog of today', () => {
  assert.ok(CHECKS.some(([id, fn]) => id === 'second-review' && fn === checkSecondReview));
  assert.deepEqual(checkSecondReview(facts({ provider: 'nonsense' })), []);
});

test('on: one sentence says which company will see the code', () => {
  const [f, ...rest] = checkSecondReview(facts({ provider: 'codex' }), BUILT);
  assert.equal(rest.length, 0);
  assert.equal(f.level, 'info');
  assert.match(f.message, /OpenAI \(ChatGPT\)/);
  assert.match(checkSecondReview(facts(own), BUILT)[0].message, /robot\[bot\]/);
});

test('a warning: unknown maker, own without an account, the same maker as the main AI', () => {
  assert.deepEqual(levels({ provider: 'nonsense' }), ['warn']);
  assert.deepEqual(levels({ provider: 'own', say: 'look' }), ['warn']);
  assert.deepEqual(levels({ provider: 'codex' }, 'codex'), ['info', 'warn']);
  assert.deepEqual(levels({ provider: 'claude' }), ['info', 'warn']);
  assert.deepEqual(levels({ provider: 'copilot' }), ['info', 'info']);
});

test('every message is in every language', () => {
  const cases = [undefined, {}, { provider: 'own' }, { ...own, account: 'owner' }, { provider: 'codex', scope: 'x' }, { provider: 'claude' }, { provider: 'copilot' }, own];
  const all = LANGUAGES.map((lang) => cases.flatMap((c) => checkSecondReview(facts(c, undefined, translator(lang)), BUILT).map((f) => f.message)));
  for (const messages of all) for (const m of messages) assert.doesNotMatch(m, /secondReview\.|\{[a-z]+\}/);
  assert.equal(new Set(all.flat()).size, all.flat().length);
});
