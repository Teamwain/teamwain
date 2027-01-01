// T9a (issue #233): yes/no in both languages, and INSTALL.md + docs/instalace.md cannot drift from QUESTIONS again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QUESTIONS, YES_NO, normalizeAnswers, normalizeYesNo } from '../answers.mjs';
import { answerKeys, genericGuide } from '../guide.mjs';
import { collectAnswers } from '../prompt.mjs';
import { runSetup } from '../run.mjs';

const YESNO_KEYS = QUESTIONS.filter((q) => q.yesNo).map((q) => q.key);
const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');

test('the yes/no questions are exactly trialIssue, chat and collaborators', () => assert.deepEqual(YESNO_KEYS, ['trialIssue', 'chat', 'collaborators']));

test('yes|no|ano|ne|booleans normalize to one stored value (ano | ne)', () => {
  for (const v of ['yes', 'YES', 'y', 'ano', 'a', true, 'true']) assert.equal(normalizeYesNo(v), 'ano', String(v));
  for (const v of ['no', 'No', 'n', 'ne', false, 'false']) assert.equal(normalizeYesNo(v), 'ne', String(v));
  assert.equal(normalizeYesNo('maybe'), 'maybe');
  assert.deepEqual(YES_NO, ['ano', 'ne']);
});

test('--answers: every yes/no key accepts both languages and stores ano | ne', () => {
  for (const [given, stored] of [['yes', 'ano'], ['no', 'ne'], ['ano', 'ano'], ['ne', 'ne'], [true, 'ano'], [false, 'ne']]) {
    for (const projectLanguage of ['en', 'cs']) {
      const { answers, errors } = normalizeAnswers({ repo: 'acme/demo', projectLanguage, trialIssue: given, chat: given, collaborators: given });
      assert.deepEqual(errors, [], `${projectLanguage} ${given}`);
      assert.equal(answers.trialIssue, stored); assert.equal(answers.chat, stored); assert.equal(answers.collaborators, stored);
      assert.equal('language' in answers, stored === 'ano'); // the chat language question applies only to chat = yes
    }
  }
});

test('a wrong yes/no answer is still rejected, and the message names both spellings', () => {
  const { errors } = normalizeAnswers({ repo: 'acme/demo', trialIssue: 'maybe' });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /trialIssue must be one of yes\/no \(ano\|ne\)/);
});

for (const [lang, hint, yes, no] of [['en', '[yes/no]', 'yes', 'no'], ['cs', '[ano/ne]', 'ano', 'ne']]) {
  test(`interactive ${lang}: the offer is ${hint}; both spellings are accepted`, async () => {
    // the default is `ano`, so the test answers the OPPOSITE: `no`/`ne` must be stored as `ne` (a default would hide a broken parser)
    for (const spelling of [no, lang === 'en' ? 'ne' : 'no']) {
      const asked = [];
      const script = [lang, 'acme/demo', '', '', '', '', '', '', '', spelling, '', ''];
      const io = { ask: async (text) => { asked.push(text); return script.shift() ?? ''; } };
      const raw = await collectAnswers(io, { say: () => {} });
      const q = asked.find((x) => x.includes(hint));
      assert.ok(q, `a question offers ${hint}: ${asked.slice(-4).join(' | ')}`);
      assert.equal(raw.trialIssue, 'ne', `${lang} ${spelling}`); // the first yes/no question, right after the build choice
      assert.deepEqual(normalizeAnswers(raw).errors, []);
    }
    assert.ok(yes);
  });
}

test('interactive en: a wrong answer is re-asked with the yes/no offer, then "no" is stored as ne', async () => {
  const said = [];
  const script = ['en', 'acme/demo', '', '', '', '', '', '', '', 'perhaps', 'no', '', ''];
  const raw = await collectAnswers({ ask: async () => script.shift() ?? '' }, { say: (s) => said.push(s) });
  assert.equal(raw.trialIssue, 'ne');
  assert.ok(said.some((s) => s.includes('yes/no')));
});

test('the whole setup with English yes/no answers works (the path of an English user and of an agent following INSTALL.md)', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-yesno-')));
  const r = await runSetup({ raw: { repo: 'acme/demo', projectLanguage: 'en', trialIssue: 'no', chat: 'no', collaborators: 'no' }, dir, checkRepo: () => null, env: {}, skipRepoCheck: true, github: false });
  assert.equal(r.code, 0, r.lines.join('\n'));
});

// ---- INSTALL.md and docs/instalace.md are checked against QUESTIONS ----
const tokens = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

test('INSTALL.md: the table of answer keys has the keys and the values of QUESTIONS, in order', () => {
  const rows = read('INSTALL.md').split('\n').filter((l) => /^\s*\| `[A-Za-z]+` \|/.test(l)).map((l) => l.split('|').map((c) => c.trim()).slice(1, -1));
  assert.deepEqual(rows.map((r) => tokens(r[0])[0]), QUESTIONS.map((q) => q.key));
  for (const [i, q] of QUESTIONS.entries()) {
    const values = tokens(rows[i][1]);
    const want = q.yesNo ? ['yes', 'no', 'ano', 'ne'] : q.choices ?? [];
    assert.deepEqual([...values].sort(), [...want].sort(), `values of ${q.key}`);
  }
});

test('docs/instalace.md: the line of answers has every key and choice of QUESTIONS (and equals the generated file)', () => {
  const doc = read('docs/instalace.md');
  assert.equal(doc, genericGuide());
  assert.ok(doc.includes(answerKeys()));
  for (const q of QUESTIONS) assert.ok(answerKeys().includes(`\`${q.key}\``), q.key);
});
