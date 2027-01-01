// T10g: the "Help" issue form is valid for GitHub (name, description, a required textarea, the help label) and holds no secret field.
// T10k (#288): one form per language (`templates/<lang>/issue-forms/help.yml`); the cs form keeps the bilingual text, the en form is English only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { HELP_LABEL } from '../constants.mjs';
import { TEMPLATES_DIR, localizedFiles } from '#core/init/plan.mjs';

const CZECH = /[ěščřžýáíéůúťďňĚŠČŘŽÝÁÍÉŮÚŤĎŇ]/;
const load = (lang) => parse(readFileSync(join(TEMPLATES_DIR, lang, 'issue-forms', 'help.yml'), 'utf8'));
const forms = { cs: load('cs'), en: load('en') };

for (const [lang, form] of Object.entries(forms)) {
  test(`${lang}: the form has a name, a description, the help label and one required free-text field`, () => {
    assert.ok(form.name);
    assert.ok(form.description);
    assert.deepEqual(form.labels, [HELP_LABEL]);
    const inputs = form.body.filter((b) => b.type !== 'markdown');
    assert.deepEqual(inputs.map((b) => [b.type, b.id, b.validations?.required]), [['textarea', 'problem', true]]);
    assert.ok(form.body.every((b) => b.type !== 'input' || !/password|token|secret|heslo|klíč/i.test(b.attributes.label)));
  });
  test(`${lang}: a warning not to paste secrets is shown`, () => {
    const md = form.body.find((b) => b.type === 'markdown').attributes.value;
    assert.match(md, lang === 'cs' ? /Nevkládej hesla/ : /Do not paste passwords/);
  });
}
test('cs: both languages are in the form (the Czech and the English warning)', () => {
  const md = forms.cs.body.find((b) => b.type === 'markdown').attributes.value;
  assert.match(md, /Nevkládej hesla/);
  assert.match(md, /Do not paste passwords/);
});
test('en: the form is English only (no Czech letter in any of its text)', () => {
  const text = readFileSync(join(TEMPLATES_DIR, 'en', 'issue-forms', 'help.yml'), 'utf8');
  assert.doesNotMatch(text, CZECH);
  assert.match(forms.en.name, /Help/);
});
test('init picks the form of the project language: en -> templates/en, cs -> templates/cs (the en file wins, the cs one is the fallback)', () => {
  assert.equal(localizedFiles(TEMPLATES_DIR, 'issue-forms', 'en').get('help.yml'), join(TEMPLATES_DIR, 'en', 'issue-forms', 'help.yml'));
  assert.equal(localizedFiles(TEMPLATES_DIR, 'issue-forms', 'cs').get('help.yml'), join(TEMPLATES_DIR, 'cs', 'issue-forms', 'help.yml'));
});
