// T19a3 + T21c (#430): the role prompts (cs / en / de) carry two rules - "use defaults" for the Task Giver (+ the Implementer's STOP mark) and "no new document without a reader".
// The test reads the templates and checks the tokens of the rules (not a whole sentence); the mark must be the constant the Dispatcher reads; a mutation (rule removed) must fail.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDEA_ASK_MARK } from '#core/human/constants.mjs';
import { wantsDefaults } from '../ready.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const ROLES = ['zadavatel', 'implementator', 'opravar', 'recenzent'];
const LANGS = ['cs', 'en', 'de'];
const read = (lang, role) => readFileSync(join(ROOT, 'templates', lang, 'routines', `${role}.md`), 'utf8');
const slop = JSON.parse(readFileSync(join(ROOT, 'teamwain.slop.json'), 'utf8'));
/** Line count of the 12 prompts before T21c; the change must not raise it (the prompts stay short). */
const PROMPT_LINES_BASELINE = 2261;

const USE_DEFAULTS = { cs: 'použij výchozí', en: 'use defaults', de: 'Standard verwenden' };
const DEFAULTS_USED = { cs: 'Použito výchozí', en: 'Defaults used', de: 'Standard verwendet' };
/** The doc rule = both config keys + the places it points to (reader / PR description / REPORT). */
const docRule = (t) => t.includes('slop.forbiddenPaths') && t.includes('budgets.docLinesTotal') && /REPORT/.test(t);

describe('the config keys named by the prompts exist', () => {
  test('teamwain.slop.json has forbiddenPaths and budgets.docLinesTotal', () => {
    assert.ok(Array.isArray(slop.forbiddenPaths) && slop.forbiddenPaths.length > 0);
    assert.equal(typeof slop.budgets?.docLinesTotal?.max, 'number');
  });
});

for (const lang of LANGS) {
  describe(`${lang}: role prompts`, () => {
    test('Task Giver: "use defaults" is understood, listed explicitly and the phrase is one the Dispatcher recognises', () => {
      const z = read(lang, 'zadavatel');
      // the en / de prompts must stay free of Czech letters (T7r), so they name their own phrase; cs names all three
      for (const phrase of lang === 'cs' ? Object.values(USE_DEFAULTS) : [USE_DEFAULTS[lang]]) assert.ok(z.includes(phrase), phrase);
      assert.ok(z.includes(DEFAULTS_USED[lang]));
      for (const phrase of Object.values(USE_DEFAULTS)) assert.equal(wantsDefaults(phrase), true, phrase);
    });
    test('Implementer: STOP with a question starts with the mark the Dispatcher reads (IDEA_ASK_MARK) and keeps the waiting label', () => {
      const i = read(lang, 'implementator');
      assert.ok(i.includes(IDEA_ASK_MARK) && i.includes('teamwain:ceka-na-info'), 'the STOP step names the mark and the label');
    });
    for (const role of ROLES) {
      test(`${role}: no new document without a reader (config keys, REPORT instead of a file)`, () => assert.ok(docRule(read(lang, role))));
    }
    test('Reviewer rates a new document as a ⚠️ remark', () => {
      const r = read(lang, 'recenzent');
      assert.ok(r.split('\n').some((l) => l.includes('slop.forbiddenPaths') && l.includes('⚠️')));
    });
  });
}

describe('mutation and size', () => {
  test('removing the rule makes the check fail (the test is not vacuous)', () => {
    for (const lang of LANGS) {
      const t = read(lang, 'opravar');
      assert.ok(docRule(t));
      assert.equal(docRule(t.replaceAll('slop.forbiddenPaths', 'x')), false);
      const i = read(lang, 'implementator');
      assert.equal(i.replaceAll(IDEA_ASK_MARK, '').includes(IDEA_ASK_MARK), false);
    }
  });
  test('the 12 prompts have no more lines than before T21c', () => {
    let total = 0;
    for (const lang of LANGS) for (const role of ROLES) total += read(lang, role).split('\n').length - (read(lang, role).endsWith('\n') ? 1 : 0);
    assert.ok(total <= PROMPT_LINES_BASELINE, `${total} > ${PROMPT_LINES_BASELINE}`);
  });
});
