// Parity port of the upstream gate-risk.test.mjs cases that depend on local-checks.mjs (skipped in T2c1-TESTY):
// the area map in gate-risk.json must agree with what the checks list actually runs. Fixture project data instead of the PM list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checksForAreas, loadGateRisk, selectChecks } from '#core/gate/gate-risk.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadChecksFile } from '#core/checks/checks-file.mjs';

const cfg = loadGateRisk(FIXTURE_PROJECT);
const list = loadChecksFile(FIXTURE_PROJECT);
const ALL_CHECK_NAMES = list.checks.map((c) => c.name);
const JEST = 'jest';

test('mapa: build:mjml (předpoklad paralelních skupin) se vybere všude, kde se vybere jest funkcí', () => {
  const prereqs = list.checks.filter((c) => c.prerequisite).map((c) => c.name);
  assert.ok(prereqs.length > 0, 'fixture needs a prerequisite check');
  for (const n of prereqs) {
    assert.ok(ALL_CHECK_NAMES.includes(n), `${n} is not in the checks list`);
    const req = cfg.areas.checks[n];
    for (const a of Object.keys(cfg.areas.paths)) if (checksForAreas(cfg, [a]).includes(JEST)) assert.ok(checksForAreas(cfg, [a]).includes(n), `oblast ${a} pustí jest bez ${n}`);
    assert.ok(req.includes('*') || cfg.areas.checks[JEST].every((a) => req.includes(a)), n);
  }
  // the review case: a change under the site/ area runs jest, therefore the prerequisite too
  assert.ok(selectChecks(['site/src/App.tsx'], cfg).checks.includes(prereqs[0]));
});

test('mapa: každá kontrola z local-checks má v gate-risk.json aspoň jednu oblast, žádné cizí jméno', () => {
  const map = cfg.areas.checks;
  for (const n of ALL_CHECK_NAMES) assert.ok(Array.isArray(map[n]) && map[n].length > 0, `kontrola „${n}“ nemá oblast v areas.checks`);
  for (const k of Object.keys(map)) assert.ok(ALL_CHECK_NAMES.includes(k), `areas.checks obsahuje neexistující kontrolu „${k}“ (přejmenovaná?)`);
  assert.equal(new Set(ALL_CHECK_NAMES).size, ALL_CHECK_NAMES.length, 'jména kontrol musí být jednoznačná');
});

test('mapa: sebetest — přejmenovaná kontrola v seznamu by test výše shodila', () => {
  const renamed = ALL_CHECK_NAMES.map((n) => (n === 'lint' ? 'lint2' : n));
  assert.ok(!Object.keys(cfg.areas.checks).every((k) => renamed.includes(k)), 'detektor by oslepl');
});
