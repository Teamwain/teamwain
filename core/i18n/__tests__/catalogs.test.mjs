// Completeness gate of the message catalogs (T7c): en <-> cs same keys and {placeholders}, valid JSON, every `t('…')` key used in code exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { LANGUAGES, LOCALES_DIR, missingKeys, resetMissing, t } from '../index.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
// Built from parts so this file itself passes the coupling gate it complements (the CI gate scans locales/ with the full pattern list).
const IDENTITY = new RegExp(['Fil' + 'HerCZ', 'partner' + '-mood', 'aif' + '-server', 'ghp_', 'sk-[A-Za-z0-9]{10}'].join('|'), 'i');
const placeholders = (s) => [...s.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).sort().join(',');

/** `{ 'area.key': text }` of one language; throws on invalid JSON (the test fails with the file name). */
function load(lang) {
  const out = {};
  for (const f of readdirSync(join(LOCALES_DIR, lang)).filter((n) => n.endsWith('.json')).sort()) {
    let data;
    try { data = JSON.parse(readFileSync(join(LOCALES_DIR, lang, f), 'utf8')); } catch (e) { assert.fail(`locales/${lang}/${f} is not valid JSON: ${e.message}`); }
    assert.ok(data && typeof data === 'object' && !Array.isArray(data), `locales/${lang}/${f}: must be a flat object`);
    for (const [k, v] of Object.entries(data)) { assert.equal(typeof v, 'string', `locales/${lang}/${f}: ${k} must be a string`); out[`${f.slice(0, -5)}.${k}`] = v; }
  }
  return out;
}
const cats = Object.fromEntries(LANGUAGES.map((l) => [l, load(l)]));

test('every language of the list has a folder; any other folder holds only the texts of the install wizard (T92r)', () => {
  const folders = readdirSync(LOCALES_DIR).filter((n) => statSync(join(LOCALES_DIR, n)).isDirectory());
  assert.deepEqual(LANGUAGES.filter((l) => !folders.includes(l)), []);
  for (const l of folders.filter((n) => !LANGUAGES.includes(n))) assert.deepEqual(readdirSync(join(LOCALES_DIR, l)), ['wizard.json'], `locales/${l}: a language of projects belongs in the list`);
});

test('every key exists in every language with the same {placeholders}', () => {
  const all = new Set(LANGUAGES.flatMap((l) => Object.keys(cats[l])));
  for (const key of all) {
    for (const l of LANGUAGES) assert.ok(key in cats[l], `${key} is missing in locales/${l}`);
    for (const l of LANGUAGES) assert.equal(placeholders(cats[l][key]), placeholders(cats.en[key]), `${key}: placeholders differ in ${l}`);
  }
});

test('every key used in code as t(\'area.key\') is in the catalog', () => {
  const used = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) { if (!['node_modules', '__tests__', 'import', 'fixtures'].includes(n)) walk(p); } else if (/\.mjs$/.test(n)) {
        for (const m of readFileSync(p, 'utf8').matchAll(/\bt\(\s*['"]([a-z][a-z0-9-]*\.[A-Za-z0-9._-]+)['"]/g)) used.push([m[1], relative(ROOT, p)]);
      }
    }
  };
  for (const d of ['core', 'bin', 'adapters', 'scripts']) walk(join(ROOT, d));
  assert.ok(used.length >= 2, 'the grep finds the keys of this slice');
  for (const [key, file] of used) assert.ok(key in cats.en, `${file}: t('${key}') is not in locales/en`);
});

test('the language list, the schema enum and the folders agree', () => {
  const schema = JSON.parse(readFileSync(join(ROOT, 'schemas', 'teamwain.config.schema.json'), 'utf8'));
  assert.deepEqual(schema.properties.project.properties.language.enum, [...LANGUAGES]);
  assert.equal('default' in schema.properties.project.properties.language, false, 'no default: unset means cs for an existing config');
});

test('CI: the coupling gate and the secret scan cover locales/', () => {
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /coupling-check\.mjs --root locales --max-file docs\/vazby\.json --max-key locales/);
  assert.ok('locales' in JSON.parse(readFileSync(join(ROOT, 'docs', 'vazby.json'), 'utf8')), 'docs/vazby.json has the key `locales`');
  assert.match(ci, /locales/);
});

test('no catalog text carries a project identity or a secret-looking value (the CI gate runs the same scan)', () => {
  for (const l of LANGUAGES) for (const [k, v] of Object.entries(cats[l])) assert.ok(!IDENTITY.test(v), `${l}/${k}`);
});

test('t(): language, fallback to en, visible missing key, interpolation', () => {
  resetMissing();
  assert.match(t('setup.question.language', {}, 'cs'), /Jazyk projektu/);
  assert.match(t('setup.question.language', {}, 'en'), /Project language/);
  assert.equal(t('setup.question.language'), t('setup.question.language', {}, 'en'), 'default language = en');
  assert.equal(t('setup.question.language', {}, 'xx'), t('setup.question.language', {}, 'en'), 'an unknown language falls back to en');
  assert.deepEqual(missingKeys(), []);
  assert.equal(t('init.languageNote', { language: 'cs', configFile: 'c.json' }, 'cs'), 'jazyk projektu: cs (project.language v c.json)');
  assert.match(t('init.languageNote', { language: 'cs' }, 'en'), /\{configFile\}/, 'a missing variable stays visible');
  assert.equal(t('nope.key', {}, 'cs'), 'nope.key', 'a missing key shows itself, no throw');
  assert.equal(t('nokey'), 'nokey');
  assert.deepEqual(missingKeys(), ['nokey', 'nope.key']);
  resetMissing();
});

// T13d: German is the third language: it has its own texts, no Czech leaks into it, and a key missing in `de` falls back to `en` (never to `cs`).
test('de: own texts, no Czech letters, fallback to en (not cs) for a missing key', () => {
  resetMissing();
  assert.match(t('setup.question.language', {}, 'de'), /Projektsprache/);
  assert.match(t('init.languageNote', { language: 'de', configFile: 'c.json' }, 'de'), /Projektsprache: de/);
  const czech = /[ěščřžýůúťďňĚŠČŘŽÝŮÚŤĎŇ]/;
  for (const [k, v] of Object.entries(cats.de)) {
    if (k === 'setup.question.language') continue; // the first question is trilingual on purpose (asked before the language is known)
    assert.ok(!czech.test(v), `de/${k} has a Czech letter`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-de-'));
  for (const l of ['en', 'cs']) mkdirSync(join(dir, l));
  mkdirSync(join(dir, 'de'));
  writeFileSync(join(dir, 'en', 'x.json'), JSON.stringify({ only: 'English', both: 'en' }));
  writeFileSync(join(dir, 'cs', 'x.json'), JSON.stringify({ only: 'Česky', both: 'cs' }));
  writeFileSync(join(dir, 'de', 'x.json'), JSON.stringify({ both: 'de' }));
  assert.equal(t('x.both', {}, 'de', { dir }), 'de');
  assert.equal(t('x.only', {}, 'de', { dir }), 'English', 'a missing German key shows English, not Czech');
  assert.deepEqual(missingKeys(), []);
  resetMissing();
});
