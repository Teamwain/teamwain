// Language choice (T7c): project.language -> --language -> en (new) / cs (an existing config without the key); fallback chain with a temp catalog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_LANGUAGE, LANGUAGES, LEGACY_LANGUAGE, clearCatalogCache, interpolate, languageProblem, pickLanguage, t, translator } from '../index.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';

const cfg = (language) => parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/demo', ...(language ? { language } : {}) } });

test('defaults: a new project is en, an existing config without the key is cs', () => {
  assert.equal(DEFAULT_LANGUAGE, 'en');
  assert.equal(LEGACY_LANGUAGE, 'cs');
  assert.equal(pickLanguage(), 'en');
  assert.equal(pickLanguage({ flag: 'cs' }), 'cs');
  assert.equal(pickLanguage({ config: cfg() }), 'cs');
  assert.equal(pickLanguage({ config: cfg(), flag: 'en' }), 'en', '--language fills the gap of an unset config');
  assert.equal(pickLanguage({ config: cfg('en'), flag: 'cs' }), 'en', 'project.language wins');
  assert.equal(pickLanguage({ flag: 'xx' }), 'en', 'an unknown flag is ignored (init validates it before)');
});

test('the schema accepts every listed language and refuses others', () => {
  for (const l of LANGUAGES) assert.equal(cfg(l).project.language, l);
  assert.throws(() => cfg('xx'), /project\.language/);
  assert.equal(languageProblem('cs'), undefined);
  assert.match(languageProblem('xx'), /en\|cs\|de/);
});

test('fallback chain: language -> en -> the key; a new language is a new folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-i18n-'));
  for (const l of ['en', 'cs']) mkdirSync(join(dir, l));
  writeFileSync(join(dir, 'en', 'demo.json'), JSON.stringify({ a: 'A {x}', b: 'B en', 'c.d': 'dots' }));
  writeFileSync(join(dir, 'cs', 'demo.json'), JSON.stringify({ a: 'A cs {x}' }));
  clearCatalogCache();
  const o = { dir };
  assert.equal(t('demo.a', { x: 1 }, 'cs', o), 'A cs 1');
  assert.equal(t('demo.b', {}, 'cs', o), 'B en', 'a key missing in cs falls back to en');
  assert.equal(t('demo.c.d', {}, 'en', o), 'dots', 'dots inside the key are fine');
  assert.equal(t('demo.zz', {}, 'cs', o), 'demo.zz');
  assert.equal(translator('cs', o)('demo.a', { x: 'y' }), 'A cs y');
  clearCatalogCache();
});

test('interpolate: only {name}, a missing or null variable stays visible, no code runs', () => {
  assert.equal(interpolate('{a}-{b}-{c}', { a: 1, b: null }), '1-{b}-{c}');
  assert.equal(interpolate('{constructor} {__proto__}', {}), '{constructor} {__proto__}');
  assert.equal(interpolate('${x} {1}', { x: 'no' }), '$no {1}');
});
