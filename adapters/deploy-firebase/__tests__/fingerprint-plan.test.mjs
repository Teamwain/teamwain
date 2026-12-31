// Fingerprint and deploy plan - node --test, on a synthetic codebase in tmp.
// Synthetic on purpose: a test over real files could be "fixed" by tidying the code and stop proving that the fingerprint sees a change.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeFingerprints, hashesOnly } from '../lib/fingerprint.mjs';
import { planDeploy, STATUS, BATCH_SIZE } from '../lib/plan.mjs';

let root;
const fdir = () => join(root, 'backend');
const write = (rel, text) => { mkdirSync(join(fdir(), rel, '..'), { recursive: true }); writeFileSync(join(fdir(), rel), text); };
const ep = (over = {}) => ({ trigger: 'callable', region: ['europe-west1'], ...over });
let endpoints;
const fps = (reg = null) => hashesOnly(computeFingerprints({ repoRoot: root, functionsDir: fdir(), endpoints, registry: reg }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'c4a-fp-'));
  write('package.json', '{"name":"x"}');
  write('package-lock.json', '{"lockfileVersion":3}');
  write('src/shared/util.ts', 'export const u = 1;\n');
  write('src/shared/other.ts', 'export const o = 1;\n');
  write('src/data/stats.json', '{"a":1}');
  write('src/a.ts', "import { u } from './shared/util';\nexport const fnA = u;\n");
  write('src/b.ts', "import { o } from './shared/other';\nexport const fnB = o;\n");
  write('src/c.ts', "export const fnC = async () => { await import('./shared/util'); };\n");
  write('src/d.ts', "import S from './data/stats.json';\nexport const fnD = S;\n");
  write('src/index.ts', [
    "import * as admin from 'firebase-admin';",
    'admin.initializeApp();',
    "export { fnA } from './a';",
    "export { fnB } from './b';",
    "export { fnC } from './c';",
    "export { fnD } from './d';",
    '',
  ].join('\n'));
  endpoints = { fnA: ep(), fnB: ep(), fnC: ep(), fnD: ep() };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const changedNames = (before, after) => Object.keys(after).filter((n) => before[n] !== after[n]).sort();

test('deterministický: dvakrát po sobě stejný výsledek', () => {
  assert.deepEqual(fps(), fps());
});

test('změna importovaného souboru změní PRÁVĚ funkce, které ho importují', () => {
  const before = fps();
  appendFileSync(join(fdir(), 'src/shared/util.ts'), '// změna\n');
  // fnA statically, fnC through a dynamic import() - both; fnB and fnD not
  assert.deepEqual(changedNames(before, fps()), ['fnA', 'fnC']);
});

test('změna JSON importu změní jen funkci, která ho importuje', () => {
  const before = fps();
  writeFileSync(join(fdir(), 'src/data/stats.json'), '{"a":2}');
  assert.deepEqual(changedNames(before, fps()), ['fnD']);
});

test('změna navázaných klíčů změní otisk (jen té funkce)', () => {
  const before = fps();
  endpoints.fnB = ep({ secrets: ['RESEND_API_KEY'] });
  assert.deepEqual(changedNames(before, fps()), ['fnB']);
});

test('změna paměti/timeoutu změní otisk', () => {
  const before = fps();
  endpoints.fnA = ep({ memory: 1024 });
  assert.deepEqual(changedNames(before, fps()), ['fnA']);
});

test('nový export v index.ts NEmění otisk ostatních; změna inicializace mění všechny', () => {
  const before = fps();
  write('src/e.ts', 'export const fnE = 1;\n');
  // With a comment and an empty line - exactly how a new export once changed all fingerprints
  appendFileSync(join(fdir(), 'src/index.ts'), "\n// 🧪 experiment, smazat\n/* blok */\nexport { fnE } from './e';\n");
  endpoints.fnE = ep({ trigger: 'http' });
  const after = fps();
  assert.deepEqual(changedNames(before, after).filter((n) => n in before), []);
  assert.ok('fnE' in after);
  writeFileSync(join(fdir(), 'src/index.ts'), `// jiná inicializace\n${require_index()}`);
  assert.deepEqual(changedNames(after, fps()), ['fnA', 'fnB', 'fnC', 'fnD', 'fnE']);
});
function require_index() {
  return [
    "import * as admin from 'firebase-admin';",
    "admin.initializeApp({ projectId: 'jiny' });",
    "export { fnA } from './a';", "export { fnB } from './b';", "export { fnC } from './c';",
    "export { fnD } from './d';", "export { fnE } from './e';", '',
  ].join('\n');
}

test('změna package-lock.json změní všechny', () => {
  const before = fps();
  writeFileSync(join(fdir(), 'package-lock.json'), '{"lockfileVersion":3,"x":1}');
  assert.equal(changedNames(before, fps()).length, 4);
});

test('CRLF a BOM otisk nemění (nezávislost na stroji)', () => {
  const before = fps();
  writeFileSync(join(fdir(), 'src/a.ts'), "﻿import { u } from './shared/util';\r\nexport const fnA = u;\r\n");
  assert.deepEqual(changedNames(before, fps()), []);
});

test('extraInputs z evidence jdou do otisku', () => {
  mkdirSync(join(root, 'site', 'src'), { recursive: true });
  writeFileSync(join(root, 'site', 'src', 'page.astro'), '<h1>a</h1>');
  const reg = { functions: [{ name: 'fnD', codebase: 'default', extraInputs: ['site/src'] }] };
  const before = fps(reg);
  writeFileSync(join(root, 'site', 'src', 'page.astro'), '<h1>b</h1>');
  assert.deepEqual(changedNames(before, fps(reg)), ['fnD']);
});

// ─── plan ──────────────────────────────────────────────────────────────────
const reg = (list) => ({ functions: list.map(([name, cls]) => ({ name, class: cls, codebase: 'default' })) });

test('plán: dávky ≤ 10, jmenovitý tvar, uvozovky kolem --only, discovery timeout', () => {
  const names = Array.from({ length: 23 }, (_, i) => `f${String(i).padStart(2, '0')}`);
  const current = Object.fromEntries(names.map((n) => [n, 'new']));
  const p = planDeploy({ current, baseline: {}, registry: reg(names.map((n) => [n, 'normal'])), options: { projectId: 'acme-demo' } });
  assert.equal(p.exitCode, 0);
  assert.deepEqual(p.steps.map((s) => s.names.length), [10, 10, 3]);
  for (const s of p.steps) {
    assert.match(s.command, /^\$env:FUNCTIONS_DISCOVERY_TIMEOUT=300; firebase deploy --project acme-demo --only "functions:default:f\d\d(,functions:default:f\d\d)*"$/);
    assert.ok(s.names.length <= BATCH_SIZE);
  }
});

test('plán: critical každá zvlášť s poznámkou, BEZE ZMĚNY se nenasazuje', () => {
  const p = planDeploy({
    current: { a: '1', b: '2', c: '3', d: '4' },
    baseline: { a: '1', b: 'x', c: 'x' },
    registry: reg([['a', 'normal'], ['b', 'critical'], ['c', 'normal'], ['d', 'critical']]),
  });
  assert.equal(p.summary[STATUS.same], 1);
  const crit = p.steps.filter((s) => s.kind === 'critical');
  assert.deepEqual(crit.map((s) => s.names), [['b'], ['d']]);
  assert.ok(crit.every((s) => /CRITICAL/.test(s.note)));
  assert.deepEqual(p.steps.filter((s) => s.kind === 'batch').map((s) => s.names), [['c']]);
});

test('plán: změna ve frozen = exit 1 a žádné kroky navíc; --allow-frozen ji vědomě pustí', () => {
  const args = { current: { f: 'new', n: 'x' }, baseline: { f: 'old', n: 'x' }, registry: reg([['f', 'frozen'], ['n', 'normal']]) };
  const p = planDeploy(args);
  assert.equal(p.exitCode, 1);
  assert.match(p.errors[0], /frozen/);
  const ok = planDeploy({ ...args, allowFrozen: 'C4b: hub soubory, vědomě' });
  assert.equal(ok.exitCode, 0);
  assert.deepEqual(ok.steps.map((s) => s.names), [['f']]);
});

test('plán: smazaná z kódu a JEN ŽIVÁ se hlásí, ale nikdy nenasazují ani nemažou', () => {
  const p = planDeploy({ current: { a: '1' }, baseline: { a: '1', gone: '2' }, registry: reg([['a', 'normal']]), live: new Set(['a', 'zombie']) });
  assert.equal(p.summary[STATUS.baselineOnly], 1);
  assert.equal(p.summary[STATUS.liveOnly], 1);
  assert.equal(p.steps.length, 0);
  assert.ok(!JSON.stringify(p).includes('functions:delete'));
});
