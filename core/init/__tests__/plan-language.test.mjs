// T7g (issue #202): `buildPlan` picks `templates/<lang>/{routines,rules}` by `project.language` and falls back to cs for a file that has no translation yet.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPlan, localizedFiles, tokenContext, TEMPLATES_DIR } from '../plan.mjs';
import { TOKEN_IDS, emit } from '#core/protocol/tokens.mjs';
import { SAMPLE_CONFIG, SAMPLE_VARS } from '#core/templates/__tests__/sample.mjs';

const plan = (language) => {
  const config = language === undefined ? SAMPLE_CONFIG : { ...SAMPLE_CONFIG, project: { ...SAMPLE_CONFIG.project, language } };
  const p = buildPlan(config, { vars: SAMPLE_VARS, ref: 'a'.repeat(40) });
  assert.deepEqual([p.missing, p.errors.filter((e) => !e.startsWith('workflows/'))], [[], []], 'routines and rules render (the workflow values are not part of this test)');
  return Object.fromEntries(p.files.map((f) => [f.path, f]));
};
const REVIEW = '.claude/routines/recenzent.md';
const FIXER = '.claude/routines/opravar.md';

describe('buildPlan: template language', () => {
  test('no language and cs give the same files, byte for byte (an existing project is unchanged)', () => {
    const none = plan(undefined);
    const cs = plan('cs');
    assert.deepEqual(Object.keys(none), Object.keys(cs));
    for (const path of Object.keys(none)) assert.equal(none[path].text, cs[path].text, path);
    assert.match(cs[REVIEW].text, /^# Routine „Recenzent“/);
    assert.ok(cs[REVIEW].text.includes('## RECENZE — oprav'), 'cs headings are the literals of today');
  });
  test('en renders the translated routines with the en protocol headings from the registry', () => {
    const en = plan('en');
    assert.match(en[REVIEW].text, /Routine "Reviewer"|Routine "Recenzent"/);
    assert.ok(en[REVIEW].text.includes(emit('review.fix', 'en')), 'review heading');
    assert.ok(en[FIXER].text.includes(emit('heading.reportOpravar', 'en')), 'fixer report heading');
    assert.ok(!en[REVIEW].text.includes('## RECENZE'), 'no cs heading in the en review routine');
    assert.ok(!en[FIXER].text.includes('## REPORT pro Chat'), 'no cs heading in the en fixer routine');
    assert.ok(!en[REVIEW].text.includes('{{'), 'every placeholder is rendered');
  });
  test('since T7h every agent template has an en file: same file list as cs, en text differs, nothing is left unrendered', () => {
    const en = plan('en');
    const cs = plan('cs');
    assert.deepEqual(Object.keys(en), Object.keys(cs));
    for (const path of Object.keys(en)) {
      if (!/^\.claude\/(routines|rules)\//.test(path)) continue;
      assert.notEqual(en[path].text, cs[path].text, `${path} is translated`);
      assert.ok(!en[path].text.includes('{{'), `${path} is rendered`);
    }
  });

  test('the `template` name stays language-neutral (the manifest records `routines/<file>`)', () => {
    assert.equal(plan('en')[REVIEW].template, 'routines/recenzent.md');
    assert.equal(plan('cs')[REVIEW].template, 'routines/recenzent.md');
  });
  test('hooks and settings.json are language-neutral', () => {
    assert.equal(plan('en')['.claude/settings.json'].text, plan('cs')['.claude/settings.json'].text);
  });
});

describe('localizedFiles / tokenContext', () => {
  test('lists cs names plus the translated ones; the language folder wins', () => {
    const cs = localizedFiles(TEMPLATES_DIR, 'routines', 'cs');
    const en = localizedFiles(TEMPLATES_DIR, 'routines', 'en');
    assert.deepEqual([...en.keys()], [...cs.keys()]);
    assert.ok(cs.get('recenzent.md').includes(`${join('templates', 'cs')}`));
    assert.ok(en.get('recenzent.md').includes(`${join('templates', 'en')}`));
    assert.ok(en.get('implementator.md').includes(`${join('templates', 'en')}`), 'translated in T7h');
    // the per-file fallback to cs still works for a file that has no translation (a new cs file before its translation)
    const dir = mkdtempSync(join(tmpdir(), 'tpl-fallback-'));
    for (const [lang, name] of [['cs', 'a.md'], ['cs', 'b.md'], ['en', 'b.md']]) { mkdirSync(join(dir, lang, 'routines'), { recursive: true }); writeFileSync(join(dir, lang, 'routines', name), 'x'); }
    const mixed = localizedFiles(dir, 'routines', 'en');
    assert.ok(mixed.get('a.md').includes(join('cs', 'routines')), 'fallback');
    assert.ok(mixed.get('b.md').includes(join('en', 'routines')), 'the language folder wins');
    assert.deepEqual([...localizedFiles(TEMPLATES_DIR, 'routines', 'xx').keys()], [...cs.keys()], 'an unknown language = cs only');
    assert.equal(localizedFiles(TEMPLATES_DIR, 'nonexistent', 'en').size, 0);
  });
  test('tokenContext has every registry id as a nested path with the text of the language', () => {
    for (const lang of ['cs', 'en']) {
      const ctx = tokenContext(lang);
      for (const id of TOKEN_IDS) assert.equal(id.split('.').reduce((o, k) => o[k], ctx), emit(id, lang), `${lang} ${id}`);
    }
  });
  test('the cs routine files in the repo are the files of the old `templates/routines` (names unchanged)', () => {
    const names = [...localizedFiles(TEMPLATES_DIR, 'routines', 'cs').keys()];
    assert.deepEqual(names, ['bezpecnostni-hlidka.md', 'dorovnani.md', 'hlidka-chatu.md', 'hodinova.md', 'implementator.md', 'nocni-smena.md', 'opravar.md', 'recenzent.md', 'revizor-zadani.md', 'zadavatel.md']);
    assert.ok(readFileSync(join(TEMPLATES_DIR, 'cs', 'routines', 'recenzent.md'), 'utf8').startsWith('# Routine „Recenzent“'));
  });
});
