// T63e (#779): a beginner is sent to the installation form by its name, so every text that names it must use the name GitHub shows.
// The template repository is built in the default language (docs/zacatecnik.md), so that is the form a new project has, whatever language the guide is in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_LANGUAGE, LANGUAGES, t } from '#core/i18n/index.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const formName = t('setup.form.name', {}, DEFAULT_LANGUAGE);

test('the root READMEs send the beginner to the form by its real name', () => {
  for (const lang of LANGUAGES) {
    const file = lang === DEFAULT_LANGUAGE ? 'README.md' : `README.${lang}.md`;
    const named = [...read(file).matchAll(/\*\*Issues\*\*,[^\n*]*\*\*([^*\n]+)\*\*/g)].map((m) => m[1]);
    assert.deepEqual(named, [formName], file);
  }
});

test('the beginner overview names the form by its real name, in every language', () => {
  for (const lang of LANGUAGES) {
    const step = t('overview.beginner.step.form', {}, lang);
    const named = [...step.matchAll(/["„]([^"„“]+)["“]/g)].map((m) => m[1]);
    assert.deepEqual(named, [formName], `locales/${lang}/overview.json: ${step}`);
  }
});
