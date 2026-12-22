// T37 (#492): `init` writes the reviewer's checklist (REVIEW.md) and names it for the routines; the routines (cs / en / de) read it from the default branch,
// the Implementer's definition of done asks for proof. An existing project (no variable) is not changed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { parseReviewItems } from '#core/queue/review-items.mjs';
import { TEMPLATES_DIR, buildPlan } from '../plan.mjs';
import { starterConfig } from '../init.mjs';
import { REVIEW_FILE, REVIEW_VAR } from '../review-file.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const routine = (lang, role) => readFileSync(join(ROOT, 'templates', lang, 'routines', `${role}.md`), 'utf8');
const config = (language) => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'none', language }) });
const plan = (language, vars = {}) => buildPlan(config(language), { vars: { teamwainDir: '/srv/pin', ...vars }, ref: 'v1', templatesDir: TEMPLATES_DIR });

describe('the plan', () => {
  test('without the variable there is no REVIEW.md (an existing project is not changed)', () => {
    assert.equal(plan('en').files.some((f) => f.path === REVIEW_FILE), false);
  });
  test('with the variable the starter checklist in the project language is a starter file (the project owns it)', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const p = plan(lang, { [REVIEW_VAR]: REVIEW_FILE });
      assert.deepEqual(p.errors, []);
      const f = p.files.find((x) => x.path === REVIEW_FILE);
      assert.equal(f.starter, true);
      assert.equal(f.template, `template-repo/REVIEW.${lang}.md`);
      assert.equal(parseReviewItems(f.text).length, 6);
    }
  });
  test('an unsafe path is an error, not a write outside the project', () => {
    for (const bad of ['/etc/x.md', '../x.md', 'a//b.md']) assert.match(plan('en', { [REVIEW_VAR]: bad }).errors.join(), /not a safe relative path/, bad);
  });
  test('the rendered routines name the checklist file only when the variable is set', () => {
    const text = (p) => p.files.filter((f) => f.path.startsWith('.claude/routines/')).map((f) => f.text).join('\n');
    assert.match(text(plan('en', { [REVIEW_VAR]: REVIEW_FILE })), /git show origin\/main:REVIEW\.md/);
    assert.doesNotMatch(text(plan('en')), /git show origin\/main:REVIEW\.md/);
  });
});

describe('teamwain init / sync', () => {
  test('init writes REVIEW.md and the variable; an existing REVIEW.md is kept; sync never overwrites it', async () => {
    const dir = tmp();
    assert.equal((await initIn(dir, '--language', 'en')).code, 0);
    assert.ok(tree(dir).includes(REVIEW_FILE));
    assert.equal(JSON.parse(read(dir, 'teamwain.templates.json')).vars[REVIEW_VAR], REVIEW_FILE);
    assert.match(read(dir, REVIEW_FILE), /^# REVIEW\.md — the reviewer's checklist/);
    writeFileSync(join(dir, REVIEW_FILE), '# my own list\n\n## X1 — mine\n');
    assert.equal((await cli('sync', '--dir', dir)).code, 0);
    assert.equal(read(dir, REVIEW_FILE), '# my own list\n\n## X1 — mine\n');
    const other = tmp();
    writeFileSync(join(other, REVIEW_FILE), '# existing\n');
    assert.equal((await initIn(other, '--language', 'en')).code, 0);
    assert.equal(read(other, REVIEW_FILE), '# existing\n');
  });
});

describe('the routines (cs / en / de)', () => {
  const MODES = ['checklistMode', 'stin', 'vynucovat'];
  for (const lang of ['cs', 'en', 'de']) {
    test(`${lang}: the Reviewer reads the checklist from the default branch, answers per item and knows both modes`, () => {
      const r = routine(lang, 'recenzent');
      const at = r.split('\n').findIndex((l) => l.startsWith('10. ') && l.includes('{{files.reviewChecklist}}'));
      assert.ok(at > 0, 'point 10 names the checklist');
      const block = r.split('\n').slice(at, at + 2).join('\n');
      assert.match(block, /git show origin\/\{\{defaultBranch\}\}:\{\{files\.reviewChecklist\}\}/);
      assert.match(block, /<ID> ✅/);
      assert.match(block, /<ID> ⚠️/);
      for (const m of MODES) assert.ok(block.includes(m), m);
      assert.ok(block.includes('{{files.prRepair}}'), 'the mode lives in the project data file');
    });
    test(`${lang}: the Implementer's definition of done asks for proof and the deploy line; the validator output is named`, () => {
      const i = routine(lang, 'implementator');
      const done = i.split('\n').find((l) => l.includes('(T37)'));
      assert.ok(done, 'the definition of done');
      const LINE = { cs: ['ověřeno po nasazení', 'ověří okno / živý test'], en: ['verified after deploy', 'verified by the window / a live test'], de: ['nach dem Deployment geprüft', 'Fenster / Live-Test prüft'] }[lang];
      for (const phrase of LINE) assert.ok(done.includes(phrase), phrase);
      assert.ok(done.includes('REPORT'));
      assert.ok(i.includes('{{files.reviewChecklist}}') && i.includes('`check`'), 'items matching touches are read before the work');
    });
    test(`${lang}: the Fixer's REPORT also holds proof and answers a checklist item`, () => {
      const o = routine(lang, 'opravar').split('\n').find((l) => l.includes('REVIEW.md'));
      assert.ok(o && o.includes('<ID> ⚠️'));
    });
  }
  test('the mode is documented in the starter and absent from the routines as a hard-coded value other than the two names', () => {
    for (const lang of ['cs', 'en', 'de']) assert.equal((routine(lang, 'recenzent').match(/vynucovat/g) ?? []).length, 1);
  });
});
