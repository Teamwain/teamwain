// T2v3 (new): files.reviewModel — the Recenzent B model rules are project data; missing / invalid = null = Opus `nejde-overit` (fail closed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadReviewModel } from '../review-model.mjs';
import { parseProjectConfig } from '../index.mjs';
import { NEJDE_OVERIT, reviewNeedsOpus, reviewRules } from '#core/approval/review-model.mjs';

const base = { schemaVersion: 1, project: { repo: 'acme/demo' } };
function project(config, files = {}, raw = {}) {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-rm-'));
  writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify(config));
  for (const [rel, data] of Object.entries(files)) { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), JSON.stringify(data)); }
  for (const [rel, text] of Object.entries(raw)) { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); }
  return root;
}
const RULES = { model: { reviewOpusPaths: ['deploy/**'], reviewOpusContentPaths: ['src/**'], reviewOpusPatterns: ['permissions:'] } };
const WQ = { limits: { day: { opusOnlyTouches: ['CLAUDE.md'] } }, repoCheck: { security: { paths: ['api/auth/**'] } } };

test('loadReviewModel: soubor z files.reviewModel → { model }; použitelné v reviewNeedsOpus', () => {
  const root = project({ ...base, files: { reviewModel: 'deploy/review-model.json' } }, { 'deploy/review-model.json': RULES });
  const cfg = loadReviewModel(root);
  assert.deepEqual(cfg, RULES);
  assert.notEqual(reviewRules(cfg, WQ), null);
  assert.deepEqual(reviewNeedsOpus({ files: [{ filename: 'deploy/x.json', patch: '@@\n+a' }] }, cfg, WQ), { opus: true, duvod: 'cesta deploy/**' });
  assert.deepEqual(reviewNeedsOpus({ files: [{ filename: 'docs/a.md', patch: '@@\n+a' }] }, cfg, WQ), { opus: false, duvod: '' });
});

test('loadReviewModel: klíč chybí / soubor chybí / není objekt / bez model = null (nikdy výjimka) → Opus nejde-overit', () => {
  const cases = [
    project(base),
    project({ ...base, files: { reviewModel: 'deploy/review-model.json' } }),
    project({ ...base, files: { reviewModel: 'deploy/review-model.json' } }, {}, { 'deploy/review-model.json': '{nesmysl' }),
    project({ ...base, files: { reviewModel: 'deploy/review-model.json' } }, { 'deploy/review-model.json': [1] }),
    project({ ...base, files: { reviewModel: 'deploy/review-model.json' } }, { 'deploy/review-model.json': { model: 'x' } }),
    project({ ...base, files: { reviewModel: 'deploy/review-model.json' } }, { 'deploy/review-model.json': { other: {} } }),
  ];
  for (const root of cases) {
    const cfg = loadReviewModel(root);
    assert.equal(cfg, null);
    assert.deepEqual(reviewNeedsOpus({ files: [{ filename: 'docs/a.md', patch: '@@\n+a' }] }, cfg, WQ), { opus: true, duvod: NEJDE_OVERIT });
  }
});

test('schema: files.reviewModel je volitelný (bez výchozí hodnoty) a platí stejná pravidla cesty jako ostatní files.*', () => {
  assert.equal(parseProjectConfig(base).files.reviewModel, undefined);
  assert.throws(() => parseProjectConfig({ ...base, files: { reviewModel: '../x.json' } }), /reviewModel/);
  assert.throws(() => parseProjectConfig({ ...base, files: { reviewModel: '/abs.json' } }), /reviewModel/);
});

test('příklady v examples/*: review-model.example.json je platná sada pravidel a files.reviewModel v configu příkladu projde schématem', () => {
  const examples = new URL('../../../examples/', import.meta.url);
  let checked = 0;
  for (const dir of readdirSync(examples)) {
    const rules = new URL(`${dir}/deploy/review-model.example.json`, examples);
    if (!existsSync(rules)) continue;
    assert.notEqual(reviewRules(JSON.parse(readFileSync(rules, 'utf8')), WQ), null, dir);
    const config = parseProjectConfig(JSON.parse(readFileSync(new URL(`${dir}/teamwain.config.json`, examples), 'utf8')));
    assert.equal(config.files.reviewModel, 'deploy/review-model.json', dir);
    checked += 1;
  }
  assert.ok(checked >= 1, 'sebetest: aspoň jeden příklad');
});
