// Parity port of upstream scripts/release/__tests__/veto-false-tap.test.mjs @ 8de3c40 (VETO-FALESNE-1, #2141): false tap reasons — a new test is not a "new endpoint",
// whole trees in vetoPaths may go through the veto. Port: the data is the sample project (core/fixtures: vetoPaths deploy/** and modules/** stand for the upstream
// firestore.indexes.json and packages/**; src/promoCode/** for promoCode); the rule of `__tests__` (a)/(b) is ported in veto-paths.test.mjs (#2141, alias in docs/testy-parita-aliasy.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vetoEligibility } from '#core/approval/veto-paths.mjs';
import { classifyRisk } from '#core/risk/risk.mjs';
import { cfg, runtimeSa, riskConfig } from './helpers.mjs';

const PATCH = '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;';
const readers = { readFile: () => 'export const a = 1;', readBase: () => null };

/** Verdict of the veto for a PR with files {path: status}; the risk reasons are computed by the real classifyRisk. */
const verdict = (statusByFile, { title = 'Fix x', cfgOver = cfg } = {}) => {
  const files = Object.keys(statusByFile);
  const risk = classifyRisk(files, riskConfig, readers);
  const patches = Object.fromEntries(files.map((f) => [f, PATCH]));
  return vetoEligibility({ files, fileStatus: statusByFile, patches, title, riskReasons: risk.reasons, ...readers, stage: 'final', riskConfig }, cfgOver, runtimeSa);
};
const DOC = 'deploy/indexes.json'; // upstream: firestore.indexes.json (B by path, inside vetoPaths, not in tapPaths)
const MOD = 'modules/a'; // upstream: packages/platform-core

test('(c) změna firestore.indexes.json → veto OK; (f) firestore.rules → klepnutí', () => {
  assert.equal(verdict({ [DOC]: 'modified' }).ok, true, JSON.stringify(verdict({ [DOC]: 'modified' }).reasons));
  const rules = verdict({ 'deploy/risk.json': 'modified' });
  assert.equal(rules.ok, false);
  assert.ok(rules.reasons.includes('deploy/risk.json: tapPaths'), JSON.stringify(rules.reasons));
});

test('(d) packages/** ve vetoPaths: mimo src veto OK, src jen kvůli [shared], package.json klepnutí (tapPaths)', () => {
  assert.equal(verdict({ [DOC]: 'modified', [`${MOD}/constants/a.ts`]: 'modified' }).ok, true);
  // a shared module in vetoPaths: the only tap reason is [shared] (fixture: basename llmRouter under src/)
  const shared = verdict({ [DOC]: 'modified', 'src/llmRouter.ts': 'modified' });
  assert.deepEqual(shared.reasons, ['sdílený modul ([shared])']);
  const pkg = `${MOD}/package.json`;
  assert.ok(verdict({ [DOC]: 'modified', [pkg]: 'modified' }).reasons.includes(`${pkg}: tapPaths`));
  for (const w of ['site/a/b.txt', 'modules/b/src/a.ts']) {
    assert.equal(verdict({ [DOC]: 'modified', [w]: 'modified' }).ok, true, w);
  }
});

test('(e) nový test pod promoCode → klepnutí (tapPaths + peníze) beze změny', () => {
  const t = 'src/promoCode/__tests__/a.test.ts';
  const res = verdict({ [t]: 'added' });
  assert.equal(res.ok, false);
  assert.ok(res.reasons.includes(`${t}: tapPaths`), JSON.stringify(res.reasons));
  assert.ok(res.reasons.includes(`${t}: peníze v cestě`), JSON.stringify(res.reasons));
});

test('mutace konfigurace: bez packages/** nebo firestore.indexes.json ve vetoPaths → klepnutí', () => {
  const without = (g) => ({ ...cfg, riskB: { ...cfg.riskB, vetoPaths: cfg.riskB.vetoPaths.filter((x) => x !== g) } });
  assert.equal(verdict({ [DOC]: 'modified', [`${MOD}/constants/a.ts`]: 'modified' }, { cfgOver: without('modules/**') }).ok, false);
  assert.equal(verdict({ [DOC]: 'modified' }, { cfgOver: without('deploy/**') }).ok, false);
});
